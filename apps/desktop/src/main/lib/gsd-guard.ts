import { type GsdToolCall, gsdHookDeny, gsdTriage } from "shared/gsd-guard";
import { judgeGsdToolCall } from "./gsd-judge";

/**
 * Which sessions are in GSD Mode. The renderer owns that (Settings and each
 * session's switch) and sends the list here whenever it changes, so the
 * PreToolUse hook's request can be answered by main alone. Empty after a
 * restart until the renderer sends it, and GSD Mode itself ends with a restart.
 */
let gsdPanes = new Set<string>();

export function setGsdPanes(paneIds: string[]): void {
	gsdPanes = new Set(paneIds);
}

/** Whether this session is in GSD Mode now. */
export const inGsdMode = (paneId: string): boolean => gsdPanes.has(paneId);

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
