import { describe, expect, test } from "bun:test";
import { answerRoute } from "./use-resume";

describe("answerRoute", () => {
	test("a running remote session's answer waits for its host, never typed blind", () => {
		const remote = { odinRemote: "box" };
		expect(answerRoute(remote, true)).toBe("delivered");
		// Not known yet, right after Odin opens.
		expect(answerRoute(remote, undefined)).toBe("delivered");
		expect(answerRoute(remote, false)).toBe("resumed");
	});

	test("one on this computer has it typed in, or opens again", () => {
		expect(answerRoute({}, true)).toBe("live");
		expect(answerRoute({}, false)).toBe("resumed");
	});
});
