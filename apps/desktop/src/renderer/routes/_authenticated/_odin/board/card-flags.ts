import { boardColumn } from "shared/board-column";
import type { PaneStatus } from "shared/tabs-types";
import { create } from "zustand";

/**
 * What the board's cards say "Dropped" about, per paneId: its PR was merged
 * or closed. The board writes it as it reads PR states; the phone's board
 * reads it to show the same line. In memory only, rebuilt on every board read.
 *
 * `column`: the column each card sits in on the desktop board, after the
 * rules the phone can't compute itself - a "Ping me" session waiting on
 * someone else in Idle, CI running in Working, an approved PR in Done.
 *
 * `own`: what `ownColumn` said when the board wrote `column`, so a reader
 * off the board can tell a session that moved since from one that did not.
 */
export const useCardFlags = create<{
	dropped: Record<string, "PR merged" | "PR closed">;
	column: Record<string, PaneStatus>;
	own: Record<string, PaneStatus>;
}>(() => ({ dropped: {}, column: {}, own: {} }));

type ColumnPane = {
	id: string;
	status?: PaneStatus;
	odinParked?: boolean;
	odinClosedIn?: PaneStatus;
};

/**
 * The column a pane's own state puts its card in, before the rules only the
 * board can apply (CI running, an approved PR, Ping me, /loop). `alive` is
 * the daemon poll's answer; undefined = not answered yet.
 */
export function ownColumn(
	pane: ColumnPane,
	alive: boolean | undefined,
): PaneStatus {
	return boardColumn(
		pane.status ?? "idle",
		alive,
		pane.odinParked ?? false,
		false,
		pane.odinClosedIn,
	);
}

/**
 * The Dev Board column of a session's card, for a screen that is not the
 * board (a task's row). The board's own answer while the session has not
 * moved since the board wrote it; once it has (a turn ended while you were on
 * Tasks), or before the board was ever opened, the pane's own.
 */
export function cardColumn(
	pane: ColumnPane,
	alive: boolean | undefined,
	flags: {
		column: Record<string, PaneStatus>;
		own: Record<string, PaneStatus>;
	},
): PaneStatus {
	const own = ownColumn(pane, alive);
	return flags.own[pane.id] === own ? (flags.column[pane.id] ?? own) : own;
}

/** The dropped map from the board's two sets; merged wins, as on the card. */
export function droppedFlags(
	closed: Set<string>,
	merged: Set<string>,
): Record<string, "PR merged" | "PR closed"> {
	const flags: Record<string, "PR merged" | "PR closed"> = {};
	for (const id of closed) flags[id] = "PR closed";
	for (const id of merged) flags[id] = "PR merged";
	return flags;
}
