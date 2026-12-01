import {
	type GsdToolCall,
	gsdHookContext,
	gsdHookDeny,
	gsdTriage,
} from "shared/gsd-guard";
import { GSD_OFF_NOTE } from "shared/gsd-policy";
import { judgeGsdToolCall } from "./gsd-judge";

/**
 * Which sessions are in GSD Mode. The renderer owns that (Settings and each
 * session's switch) and sends the list here whenever it changes, so the
 * PreToolUse hook's request can be answered by main alone. Empty after a
 * restart until the renderer sends it, and GSD Mode itself ends with a restart.
 */
let gsdPanes = new Set<string>();

/** What GSD Mode means, with the limits as Settings has them now. */
let gsdBrief = "";

export function setGsdPanes(paneIds: string[], brief = gsdBrief): void {
	gsdPanes = new Set(paneIds);
	gsdBrief = brief;
}

/** Sessions whose Claude was told GSD Mode is on, and not yet that it went off. */
const briefed = new Set<string>();

/**
 * The UserPromptSubmit hook's answer for one prompt: the brief while the
 * session is in GSD Mode, once the news that it went off, else "". With every
 * prompt, so a resumed or compacted session never works without it.
 */
export function briefForPrompt(paneId: string): string {
	if (gsdPanes.has(paneId) && gsdBrief) {
		briefed.add(paneId);
		return gsdHookContext(gsdBrief);
	}
	return briefed.delete(paneId) ? gsdHookContext(GSD_OFF_NOTE) : "";
}

/** Verdicts already given in a session, so a retried call isn't reviewed twice. */
const verdicts = new Map<string, string | null>();
const MAX_VERDICTS = 500;

/**
 * The PreToolUse hook's answer for one call: "" lets it run, else Claude
 * Code's deny JSON. A session not in GSD Mode always runs.
 */
export async function guardToolCall(
	paneId: string,
	call: GsdToolCall & { cwd?: string },
): Promise<string> {
	if (!gsdPanes.has(paneId)) return "";
	const triage = gsdTriage(call);
	if (triage.kind === "pass") return "";
	if (triage.kind === "block") return gsdHookDeny(triage.why);
	const key = `${paneId}\n${call.tool_name}\n${JSON.stringify(call.tool_input)}`;
	let why = verdicts.get(key);
	if (why === undefined) {
		try {
			why = await judgeGsdToolCall(call);
		} catch {
			// No verdict is not a pass: nobody is here to look. Not kept, so a retry asks again.
			return gsdHookDeny("the reviewer could not check it");
		}
		if (verdicts.size >= MAX_VERDICTS) verdicts.clear();
		verdicts.set(key, why);
	}
	return why ? gsdHookDeny(why) : "";
}
