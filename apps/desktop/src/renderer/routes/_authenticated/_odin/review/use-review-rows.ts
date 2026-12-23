import { useMemo } from "react";
import { useDoneStore } from "renderer/stores/done";
import { useTabsStore } from "renderer/stores/tabs/store";
import { useBacklog } from "../hooks/builtin-automations";
import { useReview } from "../hooks/useBacklogReview";
import { useOdinFeeds } from "../hooks/useOdinFeeds";
import { useOdinProfile } from "../hooks/useOdinProfile";
import { useMyTasks } from "../hooks/useOdinTasks";
import {
	foldRepeats,
	type ReviewRow,
	reviewRows,
	sessionFor,
} from "./verdicts";

/**
 * Review's rows for the active profile: `pending` is what is still to decide,
 * the ones you kept left out, and `allDropped` is what went. `dropCount` is
 * the DROP rows a click can clear - not stale, no session still on them.
 * Review draws them and the rail counts the drops off the same rows, so the
 * two agree.
 */
export function useReviewRows() {
	const backlog = useBacklog();
	const { swept, dropped, kept } = useReview((review) => review);
	const { isLoading: profileLoading } = useOdinProfile();
	const done = useDoneStore((s) => s.done);
	// A feed that hasn't answered since the reload isn't a backlog that emptied.
	const { reactions, jira, pulls, notion } = useOdinFeeds();
	const loadingKey = [
		profileLoading && "task",
		!reactions.data && "slack",
		!jira.data && "jira",
		!pulls.data && "pr",
		!notion.data && "notion",
	]
		.filter(Boolean)
		.join(",");
	// A row dropped here lives under Dropped, not among the ones still to
	// decide - including after a re-sweep, which re-checks everything still in
	// the backlog: a Jira or PR row isn't cleared at its source, and a Slack or
	// task row can still be in the feed the sweep read.
	// Dropping is marking Done, wherever it happened - a row dropped from Next
	// in line or marked Done in All tasks is a dropped row here too.
	const allDropped = useMemo(() => {
		const here = new Set(dropped.map((row) => row.key));
		const elsewhere = swept.flatMap((row) => {
			const at = done[row.key]?.at;
			// Reading material was put away to keep, not dropped.
			return at && !done[row.key]?.reading && !here.has(row.key)
				? [{ ...row, droppedAt: at }]
				: [];
		});
		return [...dropped, ...elsewhere].sort((a, b) => b.droppedAt - a.droppedAt);
	}, [dropped, swept, done]);
	const droppedKeys = useMemo(
		() => new Set(allDropped.map((row) => row.key)),
		[allDropped],
	);
	const rows = useMemo(
		() =>
			foldRepeats(
				reviewRows(swept, backlog, new Set(loadingKey.split(","))).filter(
					(row) => !droppedKeys.has(row.key),
				),
			),
		[swept, backlog, loadingKey, droppedKeys],
	);
	// A kept row stays off the list, reload or not. Dropped ones already are.
	const keptKeys = useMemo(() => new Set(kept), [kept]);
	const pending = rows.filter((row) => !keptKeys.has(row.key));

	const { todos } = useMyTasks();
	const panes = useTabsStore((state) => state.panes);
	// Every card on the board, PTY alive or not - the test Start task uses.
	// A restart leaves cards dead but resumable, and a row one is on can't be
	// dropped from here: closing the card is what ends it.
	const livePanes = useMemo(
		() => Object.values(panes).filter((pane) => !pane.completed),
		[panes],
	);
	const taskPanes = useMemo(
		() =>
			new Map(
				todos.flatMap((t) => (t.paneId ? [[t.id, t.paneId] as const] : [])),
			),
		[todos],
	);
	const hasSession = (row: ReviewRow) =>
		Boolean(sessionFor(row, livePanes, taskPanes));
	const droppable = (row: ReviewRow) =>
		row.verdict === "DROP" && !row.stale && !hasSession(row);
	const dropCount = pending.filter(droppable).length;
	return { pending, allDropped, hasSession, droppable, dropCount };
}
