import { expect, test } from "bun:test";
import { guardToolCall, setGsdPanes } from "./gsd-guard";

const send = {
	tool_name: "mcp__acme__send_message",
	tool_input: { to: "alex@example.com" },
};
const never = async () => {
	throw new Error("not asked");
};

test("a held call runs when you allow it, and stays held otherwise", async () => {
	setGsdPanes(["pane-1"]);
	const asked: string[] = [];
	const allow = async (_p: string, _c: unknown, why: string) => {
		asked.push(why);
		return true;
	};
	expect(await guardToolCall("pane-1", send, { ask: allow })).toBe("");
	expect(asked).toHaveLength(1);
	const deny = JSON.parse(
		await guardToolCall("pane-1", send, { ask: async () => false }),
	);
	expect(deny.hookSpecificOutput.permissionDecision).toBe("deny");
	// No answer (the ask throws, or no window) is a no.
	expect(await guardToolCall("pane-1", send, { ask: never })).toContain("deny");
});

test("the reviewer's pass runs without asking; a session not in GSD Mode is never checked", async () => {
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
