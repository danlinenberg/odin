import { describe, expect, test } from "bun:test";
import { utils } from "ssh2";
import { loginKeyPair, unlessStalled } from "./ssh";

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
