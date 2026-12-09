import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
	SLACK_ALLOW_RULES,
	SLACK_DENY_RULES,
	SLACK_SEND_HOOK_COMMAND,
	SLACK_SEND_HOOK_DENY,
	SLACK_SEND_HOOK_MATCHER,
} from "./agent-setup/slack-tools";
import { sessionMaySendSlack } from "./slack-send-panes";

describe("sessionMaySendSlack", () => {
	const ticked = new Set(["pane-1"]);

	test("sending off: only a ticked session may send", () => {
		expect(sessionMaySendSlack("pane-1", false, ticked)).toBe(true);
		expect(sessionMaySendSlack("pane-2", false, ticked)).toBe(false);
		expect(sessionMaySendSlack("pane-1", false, new Set())).toBe(false);
	});

	test("sending on: every session may send", () => {
		expect(sessionMaySendSlack("pane-2", true, new Set())).toBe(true);
	});
});

describe("the Slack send hook", () => {
	const run = (env: Record<string, string>) =>
		execFileSync("sh", ["-c", SLACK_SEND_HOOK_COMMAND], {
			env: { PATH: process.env.PATH ?? "", ...env },
			encoding: "utf8",
		});
	const answering = async (answer: string, pane = "pane-1") => {
		const server = Bun.serve({
			port: 0,
			fetch: (req) =>
				new Response(new URL(req.url).searchParams.get("pane") && answer),
		});
		try {
			// execFileSync would block the server: run the hook async.
			const proc = Bun.spawn(["sh", "-c", SLACK_SEND_HOOK_COMMAND], {
				env: {
					PATH: process.env.PATH ?? "",
					ODIN_PORT: String(server.port),
					ODIN_PANE_ID: pane,
				},
				stdout: "pipe",
			});
			return await new Response(proc.stdout).text();
		} finally {
			server.stop(true);
		}
	};

	test("fires for the send and schedule tools, never for a draft", () => {
		const matcher = new RegExp(SLACK_SEND_HOOK_MATCHER);
		for (const tool of SLACK_DENY_RULES) expect(matcher.test(tool)).toBe(true);
		for (const tool of SLACK_ALLOW_RULES)
			expect(matcher.test(tool)).toBe(false);
	});

	test("lets the call run only when Odin says yes for this session", async () => {
		expect(await answering("yes")).toBe("");
		expect(await answering("no")).toBe(SLACK_SEND_HOOK_DENY);
	});

	test("blocks when there is no Odin to ask: a session Odin did not start, or Odin unreachable", () => {
		expect(run({})).toBe(SLACK_SEND_HOOK_DENY);
		expect(run({ ODIN_PORT: "1", ODIN_PANE_ID: "pane-1" })).toBe(
			SLACK_SEND_HOOK_DENY,
		);
		expect(JSON.parse(SLACK_SEND_HOOK_DENY).hookSpecificOutput).toMatchObject({
			hookEventName: "PreToolUse",
			permissionDecision: "deny",
		});
	});
});
