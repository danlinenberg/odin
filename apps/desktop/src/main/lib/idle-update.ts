import type { Pane } from "shared/tabs-types";

/** An hour, as dev-pull-main: sooner, a restart reads as a crash. */
const AWAY_MS = 60 * 60 * 1000;
/** A turn that just ended often gets its next prompt by itself (Autopilot, a group note). */
const SETTLED_MS = 5 * 60 * 1000;

/** Set on the relaunch after an idle update: Odin opens behind the other apps. */
export const BACKGROUND_LAUNCH_ARG = "--background-launch";

/**
 * Nobody is using Odin and nothing runs in it, so a restart goes unnoticed.
 * Sessions waiting on you don't count: their terminals outlive the restart.
 */
export function isFullyIdle({
	now,
	inputIdleMs,
	phoneUsedAt,
	playingSound,
	panes,
	alive,
}: {
	now: number;
	/** Since the last key or mouse input anywhere on this computer. */
	inputIdleMs: number;
	/** The phone app's last request, epoch ms; 0 for none. */
	phoneUsedAt: number;
	/** A call, music or a video in the in-app browser. */
	playingSound: boolean;
	panes: Pane[];
	/** Panes whose terminal runs: a dead one's status is frozen, not true. */
	alive: Set<string>;
}): boolean {
	if (inputIdleMs < AWAY_MS || now - phoneUsedAt < AWAY_MS || playingSound)
		return false;
	return !panes.some(
		(pane) =>
			!pane.completed &&
			(!!pane.odinQueued ||
				(alive.has(pane.id) &&
					(pane.status === "working" ||
						now - (pane.odinStatusAt ?? 0) < SETTLED_MS))),
	);
}
