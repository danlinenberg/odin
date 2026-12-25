import { describe, expect, it } from "bun:test";
import { isQueuedResume, openingWithQueued } from "./queued-resume";

describe("isQueuedResume", () => {
	it("is true for a local Resume held at the gate", () => {
		expect(
			isQueuedResume({
				command: "cd '/repo' && claude --resume abc Continue",
				reason: "another agent is working in this checkout",
			}),
		).toBe(true);
	});

	it("is false for a local launch that never started", () => {
		expect(
			isQueuedResume({
				command: "cd '/repo' && claude --session-id abc 'Do the task'",
				reason: "the Mac is busy",
			}),
		).toBe(false);
	});

	it("reads a host launch from its args", () => {
		const remote = { pane: "p", repoPath: null, prompt: null };
		expect(
			isQueuedResume({
				command: "",
				reason: "host is full",
				remote: { ...remote, claudeArgs: "--resume abc" },
			}),
		).toBe(true);
		expect(
			isQueuedResume({
				command: "",
				reason: "host is full",
				remote: { ...remote, claudeArgs: "--session-id abc" },
			}),
		).toBe(false);
	});
});

describe("openingWithQueued", () => {
	const queued = { command: "claude --resume abc", reason: "busy" };
	const remote = { pane: "p", repoPath: null, claudeArgs: "--resume abc" };

	it("keeps what the waiting Resume was to say", () => {
		expect(openingWithQueued({ ...queued, prompt: "retry" }, "hello")).toBe(
			"retry\n\nhello",
		);
		expect(
			openingWithQueued(
				{ ...queued, remote: { ...remote, prompt: "retry" } },
				"hello",
			),
		).toBe("retry\n\nhello");
	});

	it("is the new one alone when the waiting Resume had nothing to say", () => {
		expect(openingWithQueued(queued, "hello")).toBe("hello");
	});

	it("does not say the same thing twice", () => {
		expect(openingWithQueued({ ...queued, prompt: "retry" }, "retry")).toBe(
			"retry",
		);
	});
});
