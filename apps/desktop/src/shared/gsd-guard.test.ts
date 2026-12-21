import { expect, test } from "bun:test";
import {
	allowedByRules,
	gsdCallSummary,
	gsdHookDeny,
	gsdTriage,
} from "./gsd-guard";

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
	expect(mcp("mcp__acme__send_draft")).toBe("block");
});

test("a draft is getting it ready, not a send: it runs", () => {
	expect(mcp("mcp__claude_ai_Slack__slack_send_message_draft")).toBe("pass");
	expect(mcp("mcp__claude_ai_Gmail__create_draft")).toBe("pass");
});

test("a connector tool that is not a send runs, as it does without Autopilot", () => {
	expect(mcp("mcp__claude-artifacts__publish_files")).toBe("pass");
	expect(mcp("mcp__claude_ai_Atlassian_MCP__createJiraIssue")).toBe("pass");
	expect(mcp("mcp__claude_ai_Notion__notion-update-page")).toBe("pass");
});

test("a tool Claude's settings allow is allowed in Autopilot too", () => {
	const rules = ["mcp__acme__send_message", "mcp__notion", "mcp__jira__*", 7];
	expect(allowedByRules("mcp__acme__send_message", rules)).toBe(true);
	expect(allowedByRules("mcp__notion__update_page", rules)).toBe(true);
	expect(allowedByRules("mcp__jira__create_issue", rules)).toBe(true);
	expect(allowedByRules("mcp__acme__send_message_now", rules)).toBe(false);
	expect(allowedByRules("mcp__notion2__update_page", rules)).toBe(false);
	expect(allowedByRules("mcp__acme__send_message", undefined)).toBe(false);
	expect(allowedByRules("Bash", ["Bash"])).toBe(false);
});

// A read-only mailbox script: signs in with a stored app password, SEARCH and FETCH only.
const IMAP_READ = `python3 - <<'PY'
import imaplib, json, os
cfg = json.load(open(os.path.expanduser("~/.config/odin.json")))
mail = imaplib.IMAP4_SSL("imap.example.com")
mail.login(cfg["email"], cfg["appPassword"])
mail.select("INBOX", readonly=True)
_, ids = mail.search(None, "UNSEEN")
for n in ids[0].split()[:5]:
    print(mail.fetch(n, "(BODY.PEEK[HEADER.FIELDS (SUBJECT FROM)])")[1][0][1])
PY`;

test("reading mail over IMAP is a read: it runs, and is not taken for a send", () => {
	expect(bash(IMAP_READ)).toBe("pass");
	expect(
		bash("sqlite3 ~/Library/Messages/chat.db 'select count(*) from message'"),
	).toBe("pass");
	expect(bash("grep -ril mail ~/notes | head")).toBe("pass");
	// Prose in a commit message or a PR body is not the mail program.
	expect(
		bash("git commit -m 'Not changed: shell commands (mail from the shell).'"),
	).toBe("pass");
	expect(bash("cat <<'EOF'\nmail is held in Autopilot\nEOF")).toBe("pass");
	expect(bash("sendmail -t < message.txt")).toBe("block");
});

test("a script that sends mail is held, and so is printing a stored password", () => {
	expect(
		bash(
			`python3 - <<'PY'\nimport smtplib\ns = smtplib.SMTP_SSL("smtp.example.com")\ns.sendmail("me@example.com", ["alex@example.com"], "hi")\nPY`,
		),
	).toBe("block");
	expect(bash("cat body.txt | mail -s hello alex@example.com")).toBe("block");
	expect(bash("security find-generic-password -s odin -w")).toBe("block");
});

test("any other shell command runs, as it does without Autopilot", () => {
	expect(bash("cd ~/tools && node fill.mjs submit")).toBe("pass");
	expect(bash("curl -X POST https://api.example.com/v1/things -d x=1")).toBe(
		"pass",
	);
	expect(bash("python3 -c 'import requests; requests.post(u)'")).toBe("pass");
	expect(bash("node fill.mjs 'https://form.asana.com/?k=abc'")).toBe("pass");
});

test("connector reads pass", () => {
	expect(mcp("mcp__claude_ai_Gmail__search_threads")).toBe("pass");
	expect(mcp("mcp__claude_ai_Google_Calendar__list_calendars")).toBe("pass");
	expect(mcp("mcp__claude_ai_Datadog__search_datadog_logs")).toBe("pass");
	expect(mcp("mcp__claude_ai_Gmail__get_message")).toBe("pass");
	expect(mcp("mcp__claude_ai_Slack__read_message")).toBe("pass");
	expect(mcp("mcp__claude_ai_Gmail__send_message")).toBe("block");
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

test("a held call is put in words for the Allow question", () => {
	expect(
		gsdCallSummary({
			tool_name: "mcp__gmail__email_command",
			tool_input: { account_name: "gmail", commands: [{ command: "NOOP" }] },
		}),
	).toEqual({
		app: "Gmail",
		what: 'email command\naccount_name: gmail\ncommands: [{"command":"NOOP"}]',
	});
	expect(
		gsdCallSummary({
			tool_name: "mcp__claude_ai_Google_Calendar__create_event",
			tool_input: {},
		}),
	).toEqual({ app: "Google Calendar", what: "create event" });
	expect(
		gsdCallSummary({
			tool_name: "Bash",
			tool_input: { command: "mail a@b.c" },
		}),
	).toEqual({ what: "Run mail" });
	expect(
		gsdCallSummary({
			tool_name: "Bash",
			tool_input: {
				command: 'grep -rnE "open -a|osascript" src | head; cat src/app.ts',
			},
		}),
	).toEqual({ what: "Search the files and read app.ts" });
	expect(
		gsdCallSummary({
			tool_name: "Bash",
			tool_input: {
				command:
					"curl -s http://127.0.0.1:$ODIN_PORT/odin --data-urlencode action=service",
				description: "Post the ECR repo ask to #devops on Slack",
			},
		}),
	).toEqual({ what: "Post the ECR repo ask to #devops on Slack" });
});
