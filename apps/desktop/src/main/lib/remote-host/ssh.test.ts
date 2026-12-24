import { describe, expect, test } from "bun:test";
import { type AddressInfo, connect, createServer } from "node:net";
import { Server, utils } from "ssh2";
import { login, loginKeyPair, runOnHost, soonest, unlessStalled } from "./ssh";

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

describe("soonest", () => {
	const hangs = () => new Promise<string>(() => {});

	test("a login that hangs is overtaken by a second one", async () => {
		let tries = 0;
		const open = () => (++tries === 1 ? hangs() : Promise.resolve("second"));
		expect(await soonest(open, () => {}, 10)).toBe("second");
		expect(tries).toBe(2);
	});

	test("a login that answers in time stays the only one", async () => {
		let tries = 0;
		const open = async () => `login ${++tries}`;
		expect(await soonest(open, () => {}, 5)).toBe("login 1");
		await Bun.sleep(20);
		expect(tries).toBe(1);
	});

	test("a login that comes in after the first is closed", async () => {
		const late = Promise.withResolvers<string>();
		const closed: string[] = [];
		let tries = 0;
		const open = () => (++tries === 1 ? late.promise : Promise.resolve("won"));
		expect(await soonest(open, (one) => closed.push(one), 5)).toBe("won");
		late.resolve("late");
		await Bun.sleep(1);
		expect(closed).toEqual(["late"]);
	});

	test("a refused login fails at once, without more tries", async () => {
		let tries = 0;
		const open = () => {
			tries++;
			return Promise.reject(new Error("Token expired"));
		};
		await expect(soonest(open, () => {}, 5)).rejects.toThrow("Token expired");
		await Bun.sleep(20);
		expect(tries).toBe(1);
	});

	test("one that fails while another is still connecting doesn't end it", async () => {
		const first = Promise.withResolvers<string>();
		const second = Promise.withResolvers<string>();
		let tries = 0;
		const open = () => (++tries === 1 ? first.promise : second.promise);
		const won = soonest(open, () => {}, 5, 2);
		await Bun.sleep(20);
		first.reject(new Error("Timed out while waiting for handshake"));
		second.resolve("second");
		expect(await won).toBe("second");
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
