import { missedStart, odinScreenStatus } from "shared/odin-screen-status";
import type { Pane } from "shared/tabs-types";

/**
 * One pass over the sessions that do not say Working: the ones whose screen
 * shows Claude mid-turn go to Working. Their turn's Start hook never got here,
 * as when a remote host could not reach this computer. `sawSpinner` carries
 * each pane's last read to the next pass (see missedStart).
 */
export async function repairMissedStarts(
	sawSpinner: Set<string>,
	deps: {
		panes: () => Record<string, Pane>;
		readScreen: (paneId: string) => Promise<string>;
		lastHookAt: (paneId: string) => number;
		setWorking: (paneId: string) => void;
	},
): Promise<void> {
	const quiet = Object.values(deps.panes()).filter(
		(pane) =>
			pane.odinTaskTitle &&
			pane.status !== "working" &&
			!pane.odinQueued &&
			// You parked it: its /compact spins too, and is no turn.
			!pane.odinParked,
	);
	await Promise.all(
		quiet.map(async ({ id }) => {
			const read = odinScreenStatus(await deps.readScreen(id).catch(() => ""));
			// The status now, not the one from before the read.
			const pane = deps.panes()[id];
			const heardAt = Math.max(pane?.odinStatusAt ?? 0, deps.lastHookAt(id));
			if (
				pane &&
				missedStart(read, pane.status, sawSpinner.has(id), Date.now() - heardAt)
			)
				deps.setWorking(id);
			if (read === "working") sawSpinner.add(id);
			else sawSpinner.delete(id);
		}),
	);
}
