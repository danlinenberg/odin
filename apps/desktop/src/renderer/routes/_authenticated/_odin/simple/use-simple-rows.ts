import { useMemo } from "react";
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
} from "../all/all-items";
import { cleanTitle } from "../all/TaskDetails";
import type { TaskRows } from "../all/TaskTable";
import { effectiveDue, isDue, useReminders } from "../components/Reminders";
import { useProjectItems } from "../projects/use-project-items";
import { useReviewRows } from "../review/use-review-rows";
import {
	type Placed,
	placeOf,
	type SimpleStatus,
	statusOf,
} from "./simple-rows";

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
	waitingOn: string | null;
	/** Why the backlog sweep thinks it is already dealt with. */
	doneHint: string | null;
}

const SESSION_LINE: Record<Exclude<SimpleStatus, "todo">, string> = {
	needs: "Odin has a question for you",
	review: "Odin finished. Check it and close it",
	progress: "Odin is working on it",
};

/** Open at its prompt with nothing asked: stopped, or put down. */
export const isWaiting = (row: Pick<SimpleRow, "pane" | "alive" | "status">) =>
	row.status === "needs" && row.alive && row.pane?.status === "idle";

const lineOf = (row: Pick<SimpleRow, "pane" | "alive" | "status">) =>
	row.status === "todo"
		? null
		: row.pane?.odinQueued
			? "Waiting for room to start"
			: isWaiting(row)
				? "Stopped. Write to Odin to go on"
				: SESSION_LINE[row.status];

export function useSimpleRows(tasks: TaskRows): SimpleRow[] {
	const { open, sessions } = useProjectItems();
	const { pending } = useReviewRows();
	const picks = useSimpleMode((s) => s.picks);
	const reminders = useReminders((s) => s.reminders);
	const notifyAt = useReminders((s) => s.notifyAt);
	const picked = useNextInLinePrompt((s) => s.offHours.picked);
	const panes = useTabsStore((s) => s.panes);
	const { waiting, sessionAlive } = tasks;

	return useMemo(() => {
		const now = Date.now();
		const list = Object.values(panes);
		const tonight = new Set(picked);
		const hints = new Map(
			pending
				.filter((row) => row.verdict === "DROP" && !row.stale)
				.map((row) => [row.key, row.evidence]),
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
				!!pane?.odinQueued,
			);
			const due = effectiveDue(key, reminders, item?.dueDate);
			const dueNow = isDue(due, now, reminders[key]?.at ?? notifyAt);
			return {
				key,
				at,
				status,
				due,
				pane,
				alive: !!alive,
				tonight: tonight.has(key),
				waitingOn: waiting[key]?.on ?? null,
				doneHint: hints.get(key) ?? null,
				place: placeOf({
					status,
					band: item ? bandOf(item, dueNow, now) : "today",
					pick: picks[key],
					tonight: tonight.has(key),
					waiting: key in waiting,
					due,
					dueNow,
				}),
			};
		};
		return [
			...open.map((item): SimpleRow => {
				const placed = place(
					item.key,
					livePanesOn(list, item)[0],
					item.at,
					item,
				);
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
							? `Waiting for ${placed.waitingOn}`
							: previewPastTitle(title, plainText(item.body ?? "")) ||
								[item.person, item.context].filter(Boolean).join(", ")),
				};
			}),
			...sessions.map((pane): SimpleRow => {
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
			}),
		];
	}, [
		open,
		sessions,
		pending,
		picks,
		reminders,
		notifyAt,
		picked,
		panes,
		waiting,
		sessionAlive,
	]);
}
