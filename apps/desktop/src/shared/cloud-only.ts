/**
 * Whether a person's sessions run on the remote computer only: "yes" for the
 * GitHub teams odin.json names, "no" for everyone when it names none. "unknown"
 * is GitHub not answering for someone it never answered for before.
 */
export type CloudOnly = "yes" | "no" | "unknown" | "no-github";

/** Why this session may not start, or null. */
export function cloudOnlyBlocker(
	rule: CloudOnly,
	{
		remote,
		isResume,
		isPastConnect,
	}: { remote: boolean; isResume: boolean; isPastConnect: boolean },
): string | null {
	// A profile from before the connect step never had to connect GitHub.
	if (rule === "no-github")
		return isPastConnect
			? "Connect GitHub first, in Settings > Connections"
			: null;
	if (rule === "unknown")
		return "Odin could not read your GitHub teams, so it does not know where your sessions may run. Try again in a moment";
	if (rule === "no" || remote) return null;
	return isResume
		? "This conversation is on this computer, and your GitHub team's sessions run on the remote computer only. Start it as a new task"
		: "Your GitHub team's sessions run on the remote computer only. Connect it in Settings > Remote";
}
