import { OPENS_WINDOW } from "./gsd-policy";

/**
 * Autopilot's guard on a session's own tool calls - not only the `!` blocks
 * Odin runs for it. A PreToolUse hook hands Odin every Bash, WebFetch and MCP
 * call a session in Autopilot makes; this sorts it before anything runs:
 * The rule is read against act: a call that only reads runs, whatever it
 * reads (files, mail over IMAP with a password Odin stores, a chat database,
 * a read-only API); a call that acts in my name or outside this machine waits
 * for my yes.
 * - "pass": plainly local or read-only - no model call, no delay;
 * - "block": plainly acts in my name outside this machine (a send, a post, a form), or prints a stored secret;
 * - "review": anything else that could act - the adversarial reviewer decides.
 * Pure, so its tests read a call the same way the guard does.
 */

export type GsdToolCall = { tool_name: string; tool_input: unknown };

export type GsdTriage =
	| { kind: "pass" }
	| { kind: "block"; why: string }
	| { kind: "review" };

const PASS = { kind: "pass" } as const;
const REVIEW = { kind: "review" } as const;
const block = (why: string): GsdTriage => ({ kind: "block", why });

/** An MCP tool whose name says it sends, posts or submits something to people. */
const MCP_SENDS =
	/(?:^|_)(?:send|reply|forward|post|publish|submit|invite|share|comment|message|email|notify|tweet|respond)(?:_|$)/i;
/** Writes or changes a draft: getting a message ready, not sending it. Sending or deleting a draft is not this. */
const MCP_DRAFTS = /(?<!(?:send|delete|remove|trash))_draft$/i;
/** An MCP tool whose name says it only reads. */
const MCP_READS =
	/(?:^|_)(?:get|list|search|read|query|fetch|find|describe|lookup|view|show|count|analy[sz]e|aggregate|inspect|explain|guide|whoami|status|discover)(?:_|$)/i;
/** An MCP tool whose name says it changes something somewhere else. */
const MCP_WRITES =
	/(?:^|_)(?:create|update|delete|remove|add|edit|set|upsert|write|upload|transition|execute|run|trigger|move|merge|close|archive|assign|apply|draft|label|mark|trash|batch|copy|rename|restore)(?:_|$)/i;

/**
 * Mail out of this machine, or a chat/email API's send endpoint. A mail
 * program counts only where a command starts: `mail` as a word in a script
 * that reads a mailbox (`mail.select("INBOX")`) is not a send.
 */
const SHELL_SENDS =
	/(?:^|[;&|(\n])\s*(?:sudo\s+)?(?:sendmail|mailx?|mutt|msmtp|swaks)(?=\s+[^=\s]|\s*$)|\bsmtplib\b|\bnodemailer\b|chat\.(?:postMessage|update|scheduleMessage)|\/messages\/send\b|\/gmail\/v1\/[^\s'"]*\/send\b|api\.sendgrid\.com|api\.mailgun\.net|api\.postmarkapp\.com/i;
/** Prints a password out of the keychain: a read, but of a secret that isn't the session's. */
const DUMPS_SECRETS = /\bsecurity\s+(?:find-\w+-password|dump-keychain)\b/i;
/** A script that reads a mailbox over IMAP, */
const IMAP = /\bimaplib\b/;
/** and what would make it more than a read: a change to the mailbox, or another network call. */
const IMAP_ACTS =
	/\.(?:append|store|copy|expunge|delete|create|rename|setacl)\(|\b(?:STORE|COPY|MOVE|EXPUNGE)\b|\brequests\.|\burllib|https?:\/\//;
/** A hosted form or a talk/application platform: the reviewer decides whether the call submits. */
const FORM_SITES =
	/\b(?:form\.asana\.com|docs\.google\.com\/forms|forms\.gle|typeform\.com|jotform\.com|tally\.so|airtable\.com\/shr|sessionize\.com|cfp\.dev|papercall\.io|pretalx)\b/i;
/** Something that can reach the network from a shell command. */
const NETWORK =
	/\b(?:curl|wget|http|https|xh|nc|ncat|ssh|scp|rsync|ftp|aws|gcloud|az|stripe|twilio|slack|ngrok)\b|\b(?:playwright|puppeteer|selenium|chromium|webdriver)\b|\bfetch\(|\brequests\.|\burllib|\baxios\b|\bsmtplib\b/i;
/** A curl/wget/httpie that writes (a body, or a non-GET method). */
const WRITE_REQUEST =
	/\b(?:curl|wget|http|xh)\b[^|;&]*(?:\s-X\s*(?:POST|PUT|PATCH|DELETE)\b|\s--request\s+(?:POST|PUT|PATCH|DELETE)\b|\s-(?:d|F)\b|\s--(?:data|data-\w+|form|form-string|json|post-data|post-file|upload-file)\b|\s-T\b)/i;
/** Only this machine and Odin's tunnel: 127.0.0.1, localhost. */
const LOCAL_ONLY = /^(?:(?!https?:\/\/(?!(?:127\.0\.0\.1|localhost)[:/])).)*$/s;
/** Running a script, a one-liner or a package binary: can do anything, the command doesn't say what. */
const RUNS_CODE =
	/\b(?:node|bun|deno|python3?|ruby|perl|php|npx|bunx|pnpx|tsx|ts-node|osascript)\b/;
/** Ordinary development work that runs code but only in the checkout. */
const DEV_WORK =
	/^\s*(?:cd\s+\S+\s*&&\s*)?(?:bunx?|npx|pnpm|npm|yarn|node|python3?|uv)\s+(?:run\s+)?(?:test|tests|tsc|biome|eslint|prettier|vitest|jest|pytest|ruff|mypy|lint|typecheck|build|install|i|add|ci|format|check|-m\s+(?:pytest|py_compile|json\.tool)|--version|-v)\b/;

function shellTriage(command: string): GsdTriage {
	if (SHELL_SENDS.test(command))
		return block("it sends mail or a chat message from the shell");
	if (DUMPS_SECRETS.test(command))
		return block("it prints a stored password or key");
	if (OPENS_WINDOW.test(command))
		return block("it opens a browser, app or terminal window on my screen");
	// Reading or filling one is preparation; only its submit is a send. The reviewer tells them apart.
	if (FORM_SITES.test(command)) return REVIEW;
	if (WRITE_REQUEST.test(command) && !LOCAL_ONLY.test(command)) return REVIEW;
	if (DEV_WORK.test(command)) return PASS;
	// Signing in to read a mailbox is a read, whichever stored password it signs in with.
	if (IMAP.test(command) && !IMAP_ACTS.test(command)) return PASS;
	if (RUNS_CODE.test(command) && NETWORK.test(command)) return REVIEW;
	// A script by file name: what it does isn't in the command.
	if (
		/\b(?:node|bun|deno|python3?|ruby|tsx|ts-node)\s+(?:-\S+\s+)*[\w./-]+\.(?:m?js|cjs|ts|mts|py|rb)\b/.test(
			command,
		)
	)
		return REVIEW;
	return PASS;
}

/** Sort one tool call. Read, Edit, Grep and the like never reach here: the hook's matcher leaves them out. */
export function gsdTriage({ tool_name, tool_input }: GsdToolCall): GsdTriage {
	const input = (tool_input ?? {}) as Record<string, unknown>;
	if (tool_name === "Bash") return shellTriage(String(input.command ?? ""));
	// WebFetch only reads a page.
	if (tool_name === "WebFetch" || tool_name === "WebSearch") return PASS;
	if (tool_name.startsWith("mcp__")) {
		const name = tool_name.split("__").pop() ?? tool_name;
		if (MCP_DRAFTS.test(name)) return PASS;
		if (MCP_SENDS.test(name))
			return block("it sends, posts or submits through a connector");
		if (MCP_READS.test(name) && !MCP_WRITES.test(name)) return PASS;
		return REVIEW;
	}
	return PASS;
}

const short = (text: string, max: number) =>
	text.length > max ? `${text.slice(0, max - 1)}…` : text;

/**
 * A held call in words for the Allow / Don't allow question: the connector it
 * uses ("Gmail"; none for a shell command) and what it would do, one input a line.
 */
export function gsdCallSummary({ tool_name, tool_input }: GsdToolCall): {
	app?: string;
	what: string;
} {
	const input = (tool_input ?? {}) as Record<string, unknown>;
	if (typeof input.command === "string" && !tool_name.startsWith("mcp__"))
		return { what: short(input.command, 600) };
	const [, server, ...rest] = tool_name.split("__");
	const words = (name: string) => name.replace(/_/g, " ").trim();
	const app = words((server ?? "").replace(/^claude_ai_/, ""));
	const lines = Object.entries(input).map(
		([key, value]) =>
			`${key}: ${short(typeof value === "string" ? value : JSON.stringify(value), 120)}`,
	);
	return {
		app: app ? app[0].toUpperCase() + app.slice(1) : undefined,
		what: [words(rest.join("__")) || tool_name, ...lines.slice(0, 6)].join(
			"\n",
		),
	};
}

/** What Claude is told when the guard holds a call. */
export function gsdHoldReason(why: string): string {
	return `Autopilot held this call: ${why}. Odin asked me to allow it and I didn't, and Autopilot never acts in my name outside this machine, or opens a window on my screen, on its own. Reading is never held, so read what you need. Don't try the held call another way. Get it ready, and leave it as an action item for me - a shell command in a \`!\` block under that item, so I can press Run - then go on with the rest.`;
}

/**
 * Whether Claude's own permissions.allow rules name this tool: what a session
 * outside Autopilot runs without asking, Autopilot runs too.
 * shortcut: connector tools only ("mcp__server__tool", "mcp__server",
 * "mcp__server__*"); a Bash(...) rule needs Claude Code's command parser,
 * add it when a shell command it allows gets held.
 */
export function allowedByRules(tool_name: string, rules: unknown): boolean {
	// A bare "Bash" rule would switch the whole shell guard off (mail, forms, windows on my screen).
	if (!tool_name.startsWith("mcp__")) return false;
	return (Array.isArray(rules) ? rules : []).some(
		(rule) =>
			typeof rule === "string" &&
			(rule === tool_name ||
				(rule.startsWith("mcp__") &&
					tool_name.startsWith(`${rule.replace(/__\*$/, "")}__`))),
	);
}

/** The PreToolUse hook's answer: deny with the reason, or nothing (the call runs). */
export function gsdHookDeny(why: string): string {
	return JSON.stringify({
		hookSpecificOutput: {
			hookEventName: "PreToolUse",
			permissionDecision: "deny",
			permissionDecisionReason: gsdHoldReason(why),
		},
	});
}

/**
 * The hook command: posts the call to Odin and prints its answer. Inline, with
 * no script file, so the remote host's copy of settings.json keeps it. No
 * Odin (or no session of Odin's) and the call runs, as before the guard.
 */
export const GSD_GUARD_HOOK_COMMAND = `[ -n "$ODIN_PORT" ] && [ -n "$ODIN_PANE_ID" ] && curl -sf -m 110 -H 'content-type: application/json' --data-binary @- "http://127.0.0.1:$ODIN_PORT/gsd/guard?pane=$ODIN_PANE_ID" || true`;

/**
 * The UserPromptSubmit hook: asks Odin what a session in Autopilot must know
 * and prints it, so the brief rides along with each prompt and never shows as
 * a message in the chat. Inline for the same reason as the guard. No Odin, or
 * a session not in Autopilot, and it prints nothing.
 */
export const GSD_BRIEF_HOOK_COMMAND = `[ -n "$ODIN_PORT" ] && [ -n "$ODIN_PANE_ID" ] && curl -sf -m 5 "http://127.0.0.1:$ODIN_PORT/gsd/brief?pane=$ODIN_PANE_ID" || true`;

/** The UserPromptSubmit hook's answer: context Claude reads with the prompt. */
export function gsdHookContext(text: string): string {
	return JSON.stringify({
		hookSpecificOutput: {
			hookEventName: "UserPromptSubmit",
			additionalContext: text,
		},
	});
}
