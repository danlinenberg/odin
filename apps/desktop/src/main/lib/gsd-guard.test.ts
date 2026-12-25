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

test("a note goes with the prompt, after the brief in Autopilot", () => {
	setGsdPanes(["a"], "Autopilot is on.");
	expect(context(briefForPrompt("b", "Tell Alex."))).toBe("Tell Alex.");
	expect(context(briefForPrompt("a", "Tell Alex."))).toBe(
		"Autopilot is on.\n\nTell Alex.",
	);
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
	// Claude retries it, reworded: held again, with nobody asked.
	const reworded = {
		...send,
		tool_input: { to: "alex@example.com", text: "hi" },
	};
	expect(await guardToolCall("pane-1", reworded, { ask: never })).toContain(
		"deny",
	);
	// Your next prompt asks again; no answer (the ask throws, or no window) is a no.
	briefForPrompt("pane-1");
	expect(await guardToolCall("pane-1", send, { ask: never })).toContain("deny");
	briefForPrompt("pane-1");
	const asked: string[] = [];
	const allow = async (_p: string, _c: unknown, why: string) => {
		asked.push(why);
		return true;
	};
	expect(await guardToolCall("pane-1", send, { ask: allow })).toBe("");
	expect(asked).toHaveLength(1);
});

test("an action you allowed in the session runs again without asking", async () => {
	setGsdPanes(["pane-9"]);
	const none = () => [];
	expect(
		await guardToolCall("pane-9", send, {
			ask: async () => true,
			allowRules: none,
		}),
	).toBe("");
	// Approved once: the same call runs, with nobody asked.
	expect(
		await guardToolCall("pane-9", send, { ask: never, allowRules: none }),
	).toBe("");
	// A different call is still held.
	const other = { ...send, tool_input: { to: "riley@example.com" } };
	expect(
		await guardToolCall("pane-9", other, { ask: never, allowRules: none }),
	).toContain("deny");
});

test("a call you asked for in the chat runs without a question", async () => {
	setGsdPanes(["pane-asked"]);
	const none = () => [];
	expect(
		await guardToolCall("pane-asked", send, {
			ask: never,
			asked: async () => true,
			allowRules: none,
		}),
	).toBe("");
	// Not asked for, or the reviewer failed: Odin asks you, as before.
	for (const asked of [async () => false, never]) {
		briefForPrompt("pane-asked");
		let questions = 0;
		const ask = async () => {
			questions++;
			return false;
		};
		expect(
			await guardToolCall("pane-asked", send, { ask, asked, allowRules: none }),
		).toContain("deny");
		expect(questions).toBe(1);
	}
});

test("a call that is not a send runs without asking; a session not in Autopilot is never checked", async () => {
	setGsdPanes(["pane-1"]);
	const call = {
		tool_name: "Bash",
		tool_input: { command: "curl -X POST https://api.example.com/v1/x -d a=1" },
	};
	expect(await guardToolCall("pane-1", call, { ask: never })).toBe("");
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
