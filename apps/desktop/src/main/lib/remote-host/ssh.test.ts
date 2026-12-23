import { describe, expect, test } from "bun:test";
import { type AddressInfo, connect, createServer } from "node:net";
import { Server, utils } from "ssh2";
import { login, loginKeyPair, runOnHost, unlessStalled } from "./ssh";

test("a login key is one ssh2 can parse, every time", () => {
	for (let i = 0; i < 50; i++) {
		const key = loginKeyPair();
		expect(utils.parseKey(key.private)).not.toBeInstanceOf(Error);
		expect(key.public).toStartWith("ssh-ed25519 ");
	}
	expect(loginKeyPair({ comment: "odin-test" }).public).toContain("odin-test");
});

describe("unlessStalled", () => {
	test("fails a copy that never answers, so the connection is dropped", async () => {
		await expect(unlessStalled(() => {}, 20)).rejects.toThrow("stopped moving");
	});

	test("a copy that keeps moving bytes outlasts the limit", async () => {
		await unlessStalled((step, done) => {
			let steps = 0;
			const timer = setInterval(() => {
				step();
				if (++steps === 5) {
					clearInterval(timer);
					done();
				}
			}, 10);
		}, 30);
	});

	test("passes on the copy's own error", async () => {
		await expect(
			unlessStalled((_step, done) => done(new Error("No such file")), 20),
		).rejects.toThrow("No such file");
	});
});

test("a command on a connection that went silent fails instead of hanging", async () => {
	const server = new Server(
		{ hostKeys: [loginKeyPair().private] },
		(client) => {
			client
				.on("error", () => {})
				.on("authentication", (auth) => auth.accept())
				.on("session", (accept) => {
					accept().on("exec", (run, _reject, info) => {
						const stream = run();
						if (info.command === "hang") {
							// The computer slept: nothing gets through, nothing closes.
							stream.write("half");
							setTimeout(() => {
								silent = true;
							}, 50);
							return;
						}
						stream.write("done");
						stream.exit(0);
						stream.end();
					});
				});
		},
	);
	let silent = false;
	await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
	const relay = createServer((near) => {
		const far = connect((server.address() as AddressInfo).port, "127.0.0.1");
		near.on("error", () => {}).on("data", (data) => silent || far.write(data));
		far.on("error", () => {}).on("data", (data) => silent || near.write(data));
		near.on("close", () => far.destroy());
	});
	await new Promise<void>((ready) => relay.listen(0, "127.0.0.1", ready));
	try {
		const client = await login(
			connect((relay.address() as AddressInfo).port, "127.0.0.1"),
			"odin",
			loginKeyPair().private,
			50,
		);
		expect(await runOnHost(client, "quick")).toBe("done");
		await expect(runOnHost(client, "hang")).rejects.toThrow("dropped");
	} finally {
		relay.close();
		server.close();
	}
});
