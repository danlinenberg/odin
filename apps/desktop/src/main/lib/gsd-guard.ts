import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	allowedByRules,
	type GsdToolCall,
	gsdCallSummary,
	gsdHookContext,
	gsdHookDeny,
	gsdTriage,
} from "shared/gsd-guard";
import { GSD_ALLOW_NOTHING, GSD_OFF_NOTE } from "shared/gsd-policy";

/**
 * Which sessions are in Autopilot. The renderer owns that (Settings and each
 * session's switch) and sends the list here whenever it changes, so the
 * PreToolUse hook's request can be answered by main alone. Empty after a
 * restart until the renderer sends it, and Autopilot itself ends with a restart.
 */
let gsdPanes = new Set<string>();

/** What Autopilot means, with the limits as Settings has them now. */
let gsdBrief = "";

export function setGsdPanes(paneIds: string[], brief = gsdBrief): void {
	gsdPanes = new Set(paneIds);
	gsdBrief = brief;
}

/** Sessions whose Claude was told Autopilot is on, and not yet that it went off. */
const briefed = new Set<string>();

/**
 * The UserPromptSubmit hook's answer for one prompt: the brief while the
 * session is in Autopilot, once the news that it went off, else "". With every
 * prompt, so a resumed or compacted session never works without it. `note`
 * is what else Odin says with this prompt.
 */
export function briefForPrompt(paneId: string, note = ""): string {
	forgetDeclined(paneId);
	let brief = "";
	if (gsdPanes.has(paneId) && gsdBrief) {
		briefed.add(paneId);
		brief = gsdBrief;
	} else if (briefed.delete(paneId)) brief = GSD_OFF_NOTE;
	const text = [brief, note].filter(Boolean).join("\n\n");
	return text && gsdHookContext(text);
}

/** Whether this session is in Autopilot now. */
export const inGsdMode = (paneId: string): boolean => gsdPanes.has(paneId);

/** Calls you allowed in a session: the same call runs from then on without asking again. */
const allowed = new Set<string>();
const MAX_ALLOWED = 500;

/**
 * Kinds of call you said no to (Don't allow, or no answer) in a session:
 * Claude's retries of the same send, reworded, are held without asking again
 * until the session's next prompt, so one no is one question.
 */
const declined = new Set<string>();
const declinedKey = (paneId: string, why: string) => `${paneId}\n${why}`;
function forgetDeclined(paneId: string): void {
	for (const key of declined)
		if (key.startsWith(`${paneId}\n`)) declined.delete(key);
}

/**
 * How long the reviewer gets to say you asked for a call, and Odin's Allow /
 * Don't allow then waits for you: together under the hook's own 110s curl
 * limit, past which the call would run.
 */
const GSD_ASKED_MS = 12_000;
export const GSD_ASK_MS = 92_000;

/** Asks you in Odin's window whether a held call may run. True only on Allow. */
export type GsdAsk = (
	paneId: string,
	call: GsdToolCall,
	why: string,
) => Promise<boolean>;

const askInWindow: GsdAsk = async (paneId, call, why) => {
	const { askRenderer } = await import("./notifications/server");
	const { app = "", what } = gsdCallSummary(call);
	const answer = await askRenderer(
		"gsd-approve",
		{ paneId, why, what, app },
		GSD_ASK_MS,
	);
	return answer === "allow";
};

/** Whether your own messages in the session plainly ask for this very call. */
export type GsdAsked = (
	paneId: string,
	call: GsdToolCall,
	why: string,
) => Promise<boolean>;

/** The most of a call the reviewer reads: a longer one it can't vouch for, so you are asked. */
const MAX_CALL_CHARS = 20_000;

/** Your own latest messages in the session, oldest first, without what Odin typed into it. */
export async function ownMessagesIn(paneId: string): Promise<string[]> {
	const { appState } = await import("./app-state");
	const sessionId = appState.data.tabsState.panes?.[paneId]?.claudeSessionId;
	if (!sessionId) return [];
	const { readTranscript } = await import("./claude-sessions/claude-sessions");
	const { isOwnMessage } = await import(
		"renderer/routes/_authenticated/_odin/board/action-items"
	);
	return (await readTranscript({ sessionId })).messages
		.filter((message) => message.role === "user" && isOwnMessage(message.text))
		.map((message) => message.text)
		.slice(-10);
}

const askedInChat: GsdAsked = async (paneId, call, why) => {
	const text = `${call.tool_name} ${JSON.stringify(call.tool_input)}`;
	if (text.length > MAX_CALL_CHARS) return false;
	const said = await ownMessagesIn(paneId);
	if (!said.length) return false;
	const { judgeGsdCommands } = await import("./gsd-judge");
	const held = await judgeGsdCommands([text], GSD_ALLOW_NOTHING, "", {
		said,
		held: [why],
		timeoutMs: GSD_ASKED_MS,
	});
	return !held[0];
};

/** permissions.allow in Claude's settings on this computer (a remote host gets a copy of them). */
function settingsAllowRules(): unknown {
	try {
		return JSON.parse(
			readFileSync(join(homedir(), ".claude", "settings.json"), "utf8"),
		).permissions?.allow;
	} catch {
		return [];
	}
}

/**
 * The PreToolUse hook's answer for one call: "" lets it run, else Claude
 * Code's deny JSON. A session not in Autopilot always runs. A call the guard
 * would hold runs when you asked for it in the session: asking is approving.
 * Else, or when the reviewer can't tell, Odin asks you (Allow / Don't allow): Allow runs it, now and
 * whenever the session makes the same call again; anything else - Don't
 * allow, no answer, no window - holds it, and holds that kind of call
 * without asking until the session's next prompt.
 */
export async function guardToolCall(
	paneId: string,
	call: GsdToolCall & { cwd?: string },
	{
		ask = askInWindow,
		asked = askedInChat,
		allowRules = settingsAllowRules,
	}: {
		ask?: GsdAsk;
		asked?: GsdAsked;
		allowRules?: () => unknown;
	} = {},
): Promise<string> {
	if (!gsdPanes.has(paneId)) return "";
	const triage = gsdTriage(call);
	if (triage.kind === "pass") return "";
	if (allowedByRules(call.tool_name, allowRules())) return "";
	const key = `${paneId}\n${call.tool_name}\n${JSON.stringify(call.tool_input)}`;
	if (allowed.has(key)) return "";
	const { why } = triage;
	if (await asked(paneId, call, why).catch(() => false)) return "";
	if (declined.has(declinedKey(paneId, why))) return gsdHookDeny(why);
	if (!(await ask(paneId, call, why).catch(() => false))) {
		declined.add(declinedKey(paneId, why));
		return gsdHookDeny(why);
	}
	if (allowed.size >= MAX_ALLOWED) allowed.clear();
	allowed.add(key);
	return "";
}
