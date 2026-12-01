import { expect, test } from "bun:test";
import { gsdHookDeny, gsdTriage } from "./gsd-guard";

const bash = (command: string) =>
	gsdTriage({ tool_name: "Bash", tool_input: { command } }).kind;
const mcp = (tool_name: string) =>
	gsdTriage({ tool_name, tool_input: {} }).kind;

test("plain local work passes without a model call", () => {
	expect(bash("git status -sb")).toBe("pass");
	expect(bash("cd apps/desktop && bun test src/shared")).toBe("pass");
	expect(bash("bunx biome check src")).toBe("pass");
	expect(bash("ls ~/repos | head")).toBe("pass");
	expect(bash("gh pr view 12 --json state")).toBe("pass");
	expect(bash("curl -s https://example.com/api/cfps")).toBe("pass");
	expect(
		bash(
			"curl -sf http://127.0.0.1:$ODIN_PORT/odin --data-urlencode action=guide",
		),
	).toBe("pass");
});

test("mail or a chat send is held outright", () => {
	expect(bash("echo hi | sendmail someone@example.com")).toBe("block");
	expect(
		bash("curl -X POST https://slack.com/api/chat.postMessage -d channel=C1"),
	).toBe("block");
	expect(mcp("mcp__claude_ai_Gmail__send_message")).toBe("block");
	expect(mcp("mcp__claude_ai_Gmail__reply")).toBe("block");
	expect(mcp("mcp__claude_ai_Slack__slack_send_message_draft")).toBe("block");
});

test("anything else that could act outside goes to the reviewer", () => {
	// The incident: a script that drove a browser to submit a form.
	expect(bash("cd ~/tools && node fill.mjs submit")).toBe("review");
	expect(bash("curl -X POST https://api.example.com/v1/things -d x=1")).toBe(
		"review",
	);
	expect(bash("python3 -c 'import requests; requests.post(u)'")).toBe("review");
	expect(mcp("mcp__claude_ai_Atlassian_MCP__createJiraIssue")).toBe("review");
	expect(mcp("mcp__claude_ai_Notion__notion-update-page")).toBe("review");
	// Naming a form site is not a send: reading or filling one is preparation.
	expect(bash("node fill.mjs 'https://form.asana.com/?k=abc'")).toBe("review");
	expect(bash("osascript -e 'tab whose URL contains \"sessionize.com\"'")).toBe(
		"review",
	);
});

test("connector reads pass", () => {
	expect(mcp("mcp__claude_ai_Gmail__search_threads")).toBe("pass");
	expect(mcp("mcp__claude_ai_Google_Calendar__list_calendars")).toBe("pass");
	expect(mcp("mcp__claude_ai_Datadog__search_datadog_logs")).toBe("pass");
});

test("the hook's deny is Claude Code's PreToolUse shape", () => {
	const out = JSON.parse(gsdHookDeny("it sends"));
	expect(out.hookSpecificOutput.permissionDecision).toBe("deny");
	expect(out.hookSpecificOutput.permissionDecisionReason).toContain(
		"action item",
	);
});

test("a session's own call that opens a window on my screen is blocked", () => {
	expect(bash('open -a Arc "https://example.com"')).toBe("block");
});
