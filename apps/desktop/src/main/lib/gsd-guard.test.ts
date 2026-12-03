import { expect, test } from "bun:test";
import { GSD_OFF_NOTE } from "shared/gsd-policy";
import { briefForPrompt, guardToolCall, setGsdPanes } from "./gsd-guard";

const context = (answer: string) =>
	JSON.parse(answer).hookSpecificOutput.additionalContext;

test("the brief rides with every prompt of a session in Autopilot, and the news that it went off once", () => {
	setGsdPanes(["a"], "Autopilot is on.");
	expect(briefForPrompt("b")).toBe("");
	expect(context(briefForPrompt("a"))).toBe("Autopilot is on.");
	expect(context(briefForPrompt("a"))).toBe("Autopilot is on.");
	// The list alone changes: the brief stays as it was sent.
	setGsdPanes([]);
	expect(context(briefForPrompt("a"))).toBe(GSD_OFF_NOTE);
	expect(briefForPrompt("a")).toBe("");
});

const send = {
	tool_name: "mcp__acme__send_message",
	tool_input: { to: "alex@example.com" },
};
const never = async () => {
	throw new Error("not asked");
};

test("a held call stays held until you allow it", async () => {
	setGsdPanes(["pane-1"]);
	const deny = JSON.parse(
		await guardToolCall("pane-1", send, { ask: async () => false }),
	);
	expect(deny.hookSpecificOutput.permissionDecision).toBe("deny");
	// No answer (the ask throws, or no window) is a no.
	expect(await guardToolCall("pane-1", send, { ask: never })).toContain("deny");
	const asked: string[] = [];
	const allow = async (_p: string, _c: unknown, why: string) => {
		asked.push(why);
		return true;
	};
	expect(await guardToolCall("pane-1", send, { ask: allow })).toBe("");
	expect(asked).toHaveLength(1);
});

test("an action you allowed in the session runs again without asking or a review", async () => {
	setGsdPanes(["pane-9"]);
	const post = {
		tool_name: "Bash",
		tool_input: { command: "curl -X POST https://api.example.com/v1/x -d a=1" },
	};
	const hold = async () => "it posts to an outside service";
	// Held while nobody answers.
	expect(
		await guardToolCall("pane-9", post, {
			ask: async () => false,
			judge: hold,
		}),
	).toContain("deny");
	expect(
		await guardToolCall("pane-9", post, { ask: async () => true, judge: hold }),
	).toBe("");
	// Approved once: the same call runs, with nobody asked.
	expect(
		await guardToolCall("pane-9", post, { ask: never, judge: never }),
	).toBe("");
	// A different call, or another session, is still held.
	const other = {
		...post,
		tool_input: { command: `${post.tool_input.command}0` },
	};
	expect(
		await guardToolCall("pane-9", other, { ask: never, judge: hold }),
	).toContain("deny");
});

test("the reviewer's pass runs without asking; a session not in Autopilot is never checked", async () => {
	setGsdPanes(["pane-1"]);
	const call = { tool_name: "Bash", tool_input: { command: "node build.mjs" } };
	expect(
		await guardToolCall("pane-1", call, {
			ask: never,
			judge: async () => null,
		}),
	).toBe("");
	expect(await guardToolCall("pane-2", send, { ask: never })).toBe("");
});

test("a tool Claude's settings allow runs in Autopilot without asking", async () => {
	setGsdPanes(["pane-allow"]);
	expect(
		await guardToolCall("pane-allow", send, {
			ask: never,
			allowRules: () => [send.tool_name],
		}),
	).toBe("");
});
