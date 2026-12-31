import { useEffect, useMemo } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useNextInLinePrompt } from "renderer/stores/next-in-line-prompt";
import { useSimpleMode } from "renderer/stores/simple-mode";
import { useTabsStore } from "renderer/stores/tabs/store";
import { boardColumn } from "shared/board-column";
import type { Pane } from "shared/tabs-types";
import {
	type AllItem,
	bandOf,
	livePanesOn,
	plainText,
	previewPastTitle,
	rowOfPane,
	urgencyOf,
} from "../all/all-items";
import { useManualMerges } from "../all/manual-merges";
import { cleanTitle } from "../all/TaskDetails";
import type { TaskRows } from "../all/TaskTable";
import { useTaskMeta } from "../all/task-meta";
import { effectiveDue, isDue, useReminders } from "../components/Reminders";
import { useProjectItems } from "../projects/use-project-items";
import { useReviewRows } from "../review/use-review-rows";
import {
	type Placed,
	placeOf,
	rowWith,
	sourceRating,
	statusOf,
} from "./simple-rows";
import { useStartingTasks } from "./start-task";

/** A task as Simple mode shows it: a row of Tasks, or a session with no row. */
export interface SimpleRow extends Placed {
	title: string;
	source: string;
	person: string | null;
	/** The line under the title. */
	line: string;
	url: string | null;
	/** Set unless the task is only a session somebody started on the board. */
	item?: AllItem;
	/** The newest open session on it. */
	pane?: Pane;
	/** That session's terminal still runs. */
	alive: boolean;
	tonight: boolean;
	/** Who has to do their part first, and the day it comes back anyway. */
	waitingOn: string | null;
	waitingUntil: string | null;
	/** Why the backlog sweep thinks it is already dealt with. */
	doneHint: string | null;
	/** Finished already, and open because you picked it in Search all. */
	closed?: boolean;
}

/** What to open by name: a task's key, a session on it, or both. */
export interface Asked {
	key?: string;
	paneId?: string;
}

/** Open at its prompt with nothing asked: stopped, or put down. */
export const isWaiting = (row: Pick<SimpleRow, "pane" | "alive" | "status">) =>
	row.status === "needs" && row.alive && row.pane?.status === "idle";

/** What the row's status leaves out: empty when it says it all, null when nobody started. */
const lineOf = (row: Pick<SimpleRow, "pane" | "alive" | "status">) =>
	row.status === "todo"
		? null
		: row.pane?.odinQueued
			? "Waiting for room to start"
			: isWaiting(row)
				? "Stopped. Write to Odin to go on"
				: "";

/**
 * The list's rows, and the one you asked for by name when the list leaves it
 * out (your own PR, a finished task) or shows a newer session on it.
 * `rowOn` is the row of any open session, listed or not.
 */
export function useSimpleRows(
	tasks: TaskRows,
	asked: Asked | null,
): {
	rows: SimpleRow[];
	found: SimpleRow | null;
	rowOn: (paneId: string) => SimpleRow | null;
} {
	const { open, every, sessions } = useProjectItems();
	const askedKey = asked?.key;
	const askedPane = asked?.paneId;
	const { pending } = useReviewRows();
	const picks = useSimpleMode((s) => s.picks);
	const stars = useSimpleMode((s) => s.stars);
	const reminders = useReminders((s) => s.reminders);
	const notifyAt = useReminders((s) => s.notifyAt);
	const picked = useNextInLinePrompt((s) => s.offHours.picked);
	const panes = useTabsStore((s) => s.panes);
	const { waiting, sessionAlive } = tasks;
	const queue = useTaskMeta((s) => s.queue);
	const merges = useManualMerges((s) => s.groups);
	const starting = useStartingTasks((s) => s.keys);

	// One that just started is in no list of live sessions yet, and would wait
	// under To do until the next poll.
	const utils = electronTrpc.useUtils();
	const unlisted = Object.values(panes)
		.filter(
			(pane) => pane.status === "working" && sessionAlive(pane.id) === false,
		)
		.map((pane) => pane.id)
		.sort()
		.join(",");
	// biome-ignore lint/correctness/useExhaustiveDependencies: the id list is the trigger
	useEffect(() => {
		if (unlisted) void utils.terminal.listDaemonSessions.invalidate();
	}, [unlisted]);

	return useMemo(() => {
		const now = Date.now();
		const list = Object.values(panes);
		const tonight = new Set(picked);
		const hints = new Map(
			pending
				.filter((row) => row.verdict === "DROP" && !row.stale)
				.map((row) => [row.key, row.evidence]),
		);
		const keys = new Set(open.map((item) => item.key));
		// A project brings back a row that another one took in.
		const mergedAway = (item: AllItem) =>
			!livePanesOn(list, item).length &&
			merges.some(
				([head, ...rest]) =>
					!!head && keys.has(head) && rest.includes(item.key),
			);
		const place = (
			key: string,
			pane: Pane | undefined,
			at: number,
			item?: AllItem,
		) => {
			const alive = pane ? sessionAlive(pane.id) : undefined;
			const status = statusOf(
				pane
					? boardColumn(
							pane.status ?? "idle",
							alive,
							pane.odinParked ?? false,
							false,
							pane.odinClosedIn,
						)
					: null,
				!!pane?.odinQueued || starting.includes(key),
			);
			const due = effectiveDue(key, reminders, item?.dueDate);
			const dueNow = isDue(due, now, reminders[key]?.at ?? notifyAt);
			return {
				key,
				at,
				starred: pane?.odinStarred ?? stars.includes(key),
				high:
					!!item &&
					urgencyOf(
						item.sourcePriority !== undefined
							? item.priority
							: sourceRating(item),
					) === "high",
				status,
				due,
				pane,
				alive: !!alive,
				tonight: tonight.has(key),
				waitingOn: waiting[key] ? waiting[key].on || "someone else" : null,
				waitingUntil: waiting[key]?.until ?? null,
				doneHint: hints.get(key) ?? null,
				place: placeOf({
					status,
					band: queue.includes(key)
						? "now"
						: item
							? bandOf(item, dueNow, now)
							: "today",
					pick: picks[key],
					tonight: tonight.has(key),
					waiting: key in waiting,
					due,
					dueNow,
				}),
			};
		};
		const taskRow = (
			item: AllItem,
			pane: Pane | undefined = livePanesOn(list, item)[0],
		): SimpleRow => {
			const placed = place(item.key, pane, item.at, item);
			const title = cleanTitle(item.title);
			return {
				...placed,
				item,
				title,
				source: item.source,
				person: item.person,
				url: item.url,
				line:
					lineOf(placed) ??
					(placed.waitingOn
						? `Waiting on ${placed.waitingOn}`
						: previewPastTitle(title, plainText(item.body ?? "")) ||
							[item.person, item.context].filter(Boolean).join(", ")),
			};
		};
		const sessionRow = (pane: Pane): SimpleRow => {
			const placed = place(
				`session:${pane.id}`,
				pane,
				Number(pane.id.split("-")[1]) || 0,
			);
			return {
				...placed,
				title: pane.odinTaskTitle ?? pane.userTitle ?? pane.name,
				source: "Tasks",
				person: null,
				url: null,
				line: lineOf(placed) ?? "Paused. Write to Odin to go on",
			};
		};
		const rows = [
			...open.filter((item) => !mergedAway(item)).map((item) => taskRow(item)),
			...sessions.map(sessionRow),
		];
		const rowOn = (paneId: string): SimpleRow | null => {
			const pane = panes[paneId];
			if (!pane) return null;
			const listed = rows.find((row) => row.pane?.id === pane.id);
			if (listed) return listed;
			const item =
				rowOfPane(
					rows.flatMap((row) => row.item ?? []),
					pane,
				) ?? rowOfPane(every, pane);
			return item ? taskRow(item, pane) : sessionRow(pane);
		};
		const findAsked = (): SimpleRow | null => {
			const onPane = askedPane ? rowOn(askedPane) : null;
			if (onPane) return onPane;
			if (!askedKey) return null;
			const listed = rowWith(rows, askedKey);
			if (listed) return listed;
			const item = every.find((row) => row.key === askedKey);
			return item ? { ...taskRow(item), closed: item.done } : null;
		};
		return { rows, found: findAsked(), rowOn };
	}, [
		open,
		every,
		askedKey,
		askedPane,
		sessions,
		pending,
		picks,
		stars,
		reminders,
		notifyAt,
		picked,
		queue,
		merges,
		starting,
		panes,
		waiting,
		sessionAlive,
	]);
}
