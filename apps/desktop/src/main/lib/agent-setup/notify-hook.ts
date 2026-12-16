import fs from "node:fs";
import path from "node:path";
import {
	BROWSER_RULE,
	ODIN_TASK_RULE,
	PR_SCREENSHOT_RULE,
	SCHEDULE_RULE,
	SHELL_RULE,
	STE_RULE,
	VIDEO_RULE,
	VOICE_RULE,
	voiceRuleWith,
} from "shared/constants";
import { env } from "shared/env.shared";
import {
	SECRET_SCRUB_SCRIPT,
	SECRET_SCRUB_SCRIPT_NAME,
} from "../session-secrets/scrub";
import { HOOKS_DIR } from "./paths";

export const NOTIFY_SCRIPT_NAME = "notify.sh";
export const NOTIFY_SCRIPT_MARKER = "# Odin agent notification hook v11";

const NOTIFY_SCRIPT_TEMPLATE_PATH = path.join(
	__dirname,
	"templates",
	"notify-hook.template.sh",
);

export const SUBAGENT_CAP_SCRIPT_NAME = "subagent-cap.sh";
const SUBAGENT_CAP_SCRIPT_MARKER = "# Odin subagent cap hook v1";
const DEFAULT_SUBAGENT_CAP = 4;

export const SHELL_RULE_SCRIPT_NAME = "shell-rule.sh";
const SHELL_RULE_SCRIPT_MARKER = "# Odin shell rule hook v5";

export const SESSION_START_CONTEXT_MAX = 10_000;

/** A session's SessionStart context: the Shell, Odin task, video, schedule and STE rules, and my voice guide when Odin has one. */
export const sessionStartOutput = (voiceGuide: string) => {
	const rules = `${SHELL_RULE}\n\n${ODIN_TASK_RULE}\n\n${VIDEO_RULE}\n\n${PR_SCREENSHOT_RULE}\n\n${BROWSER_RULE}\n\n${SCHEDULE_RULE}\n\n${STE_RULE}`;
	const withGuide = `${rules}\n\n${voiceRuleWith(voiceGuide)}`;
	return {
		hookSpecificOutput: {
			hookEventName: "SessionStart",
			// Claude Code shows the session only a short preview of context over this size, which would cut the guide off.
			additionalContext:
				withGuide.length <= SESSION_START_CONTEXT_MAX
					? withGuide
					: `${rules}\n\n${VOICE_RULE}`,
		},
	};
};

/**
 * A template script as bash can run it: LF line ends. A copy with CRLF (a
 * Windows checkout or build) fails on its first line, on this machine and on
 * the remote hosts its notify.sh is copied to.
 */
export function readScriptTemplate(file: string): string {
	return fs.readFileSync(file, "utf-8").replaceAll("\r\n", "\n");
}

export function getShellRuleScriptContent(): string {
	// Odin down or too old to answer: the rules without the guide inside.
	const output = JSON.stringify(sessionStartOutput(""));
	return readScriptTemplate(
		path.join(__dirname, "templates", "shell-rule.template.sh"),
	)
		.replaceAll("{{MARKER}}", SHELL_RULE_SCRIPT_MARKER)
		.replaceAll("{{OUTPUT_JSON}}", output);
}

function writeFileIfChanged(
	filePath: string,
	content: string,
	mode: number,
): boolean {
	const existing = fs.existsSync(filePath)
		? fs.readFileSync(filePath, "utf-8")
		: null;
	if (existing === content) {
		try {
			fs.chmodSync(filePath, mode);
		} catch {
			// Best effort.
		}
		return false;
	}

	fs.writeFileSync(filePath, content, { mode });
	return true;
}

export function getNotifyScriptPath(): string {
	return path.join(HOOKS_DIR, NOTIFY_SCRIPT_NAME);
}

export function getNotifyScriptContent(): string {
	const template = readScriptTemplate(NOTIFY_SCRIPT_TEMPLATE_PATH);
	return template
		.replaceAll("{{MARKER}}", NOTIFY_SCRIPT_MARKER)
		.replaceAll("{{DEFAULT_PORT}}", String(env.DESKTOP_NOTIFICATIONS_PORT));
}

export function createNotifyScript(): void {
	const notifyPath = getNotifyScriptPath();
	const script = getNotifyScriptContent();
	const changed = writeFileIfChanged(notifyPath, script, 0o755);
	console.log(`[agent-setup] ${changed ? "Updated" : "Verified"} notify hook`);

	const capScript = readScriptTemplate(
		path.join(__dirname, "templates", "subagent-cap.template.sh"),
	)
		.replaceAll("{{MARKER}}", SUBAGENT_CAP_SCRIPT_MARKER)
		.replaceAll("{{DEFAULT_CAP}}", String(DEFAULT_SUBAGENT_CAP));
	writeFileIfChanged(
		path.join(HOOKS_DIR, SUBAGENT_CAP_SCRIPT_NAME),
		capScript,
		0o755,
	);
	writeFileIfChanged(
		path.join(HOOKS_DIR, SHELL_RULE_SCRIPT_NAME),
		getShellRuleScriptContent(),
		0o755,
	);
	writeFileIfChanged(
		path.join(HOOKS_DIR, SECRET_SCRUB_SCRIPT_NAME),
		SECRET_SCRUB_SCRIPT,
		0o755,
	);
}
