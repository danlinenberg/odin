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
import { GSD_OFF_NOTE } from "shared/gsd-policy";
import { judgeGsdToolCall } from "./gsd-judge";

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
 * prompt, so a resumed or compacted session never works without it.
 */
export function briefForPrompt(paneId: string): string {
	if (gsdPanes.has(paneId) && gsdBrief) {
		briefed.add(paneId);
		return gsdHookContext(gsdBrief);
	}
	return briefed.delete(paneId) ? gsdHookContext(GSD_OFF_NOTE) : "";
}

/** Whether this session is in Autopilot now. */
export const inGsdMode = (paneId: string): boolean => gsdPanes.has(paneId);

/** Verdicts already given in a session, so a retried call isn't reviewed twice. */
const verdicts = new Map<string, string | null>();
const MAX_VERDICTS = 500;

/** Calls you allowed in a session: the same call runs from then on without asking again. */
const allowed = new Set<string>();

/** How long Odin's Allow / Don't allow waits for you: under the hook's own 110s curl limit. */
export const GSD_ASK_MS = 95_000;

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
 * would hold asks you first (Allow / Don't allow): Allow runs it, now and
 * whenever the session makes the same call again; anything else - Don't
 * allow, no answer, no window - holds it.
 */
export async function guardToolCall(
	paneId: string,
	call: GsdToolCall & { cwd?: string },
	{
		ask = askInWindow,
		judge = judgeGsdToolCall,
		allowRules = settingsAllowRules,
	}: {
		ask?: GsdAsk;
		judge?: typeof judgeGsdToolCall;
		allowRules?: () => unknown;
	} = {},
): Promise<string> {
	if (!gsdPanes.has(paneId)) return "";
	const triage = gsdTriage(call);
	if (triage.kind === "pass") return "";
	if (allowedByRules(call.tool_name, allowRules())) return "";
	const key = `${paneId}\n${call.tool_name}\n${JSON.stringify(call.tool_input)}`;
	if (allowed.has(key)) return "";
	let why: string | null;
	if (triage.kind === "block") why = triage.why;
	else {
		const known = verdicts.get(key);
		if (known !== undefined) why = known;
		else {
			try {
				why = await judge(call);
				if (verdicts.size >= MAX_VERDICTS) verdicts.clear();
				verdicts.set(key, why);
			} catch {
				// No verdict is not a pass: you decide. Not kept, so a retry asks the reviewer again.
				why = "the reviewer could not check it";
			}
		}
	}
	if (!why) return "";
	if (!(await ask(paneId, call, why).catch(() => false)))
		return gsdHookDeny(why);
	if (allowed.size >= MAX_VERDICTS) allowed.clear();
	allowed.add(key);
	return "";
}
