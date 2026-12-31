import { toast } from "@odin/ui/sonner";
import {
	canPickForTonight,
	MAX_NIGHT_PICKS,
	toggleNightPick,
	useNextInLinePrompt,
} from "renderer/stores/next-in-line-prompt";
import { type SimpleWhen, useSimpleMode } from "renderer/stores/simple-mode";
import type { AllItem } from "../all/all-items";
import { mergeTicked } from "../all/manual-merges";
import type { TaskRows } from "../all/TaskTable";
import { dayAfter, useTaskMeta } from "../all/task-meta";
import { useNightAgentIntro } from "../board/NightAgentIntro";
import { useDropMany } from "../components/DropHint";
import { dayOf, useReminders } from "../components/Reminders";
import { guardTasksDone } from "../hooks/done-guard";
import { endSession } from "../hooks/useDone";
import { usePing } from "./use-ping";
import type { SimpleRow } from "./use-simple-rows";

/** Whether Odin can start this task by itself tonight. */
export const canRunTonight = (row: SimpleRow): boolean =>
	!!row.item && !row.pane && canPickForTonight(row.item);

/** When a task you wait on somebody for comes back to you. */
export const WAIT_DAYS = [
	{ days: 1, label: "tomorrow" },
	{ days: 3, label: "in 3 days" },
	{ days: 7, label: "in a week" },
];

/** A task with a session keeps its own row: the session is its own work. */
export const canMerge = (rows: SimpleRow[]): boolean =>
	rows.length > 1 && rows.every((row) => row.item && !row.pane);

/** Done, Not needed, When and Run tonight, for one task or every ticked one. */
export function useRowActions(
	tasks: TaskRows,
	showWeek: (from: string) => void,
) {
	const dropMany = useDropMany("Not needed");
	const night = useNightAgentIntro();
	const { pingDialog, pingWhen, stopPing } = usePing();

	const finish = (rows: SimpleRow[], isNotNeeded: boolean) => {
		const items = rows.flatMap((row): AllItem[] =>
			row.item ? [row.item] : [],
		);
		guardTasksDone(items, async () => {
			if (isNotNeeded) {
				// A row Slack refused to put away stays, and its session with it.
				if (items.length && (await dropMany(items)) < items.length) return;
			} else for (const item of items) tasks.finish(item);
			for (const row of rows) {
				tasks.dequeue(row.key);
				if (row.pane) endSession(row.pane.id);
				if (row.tonight) toggleNightPick(row.key);
				useSimpleMode.getState().setWhen(row.key, null);
			}
		});
	};

	const setTonight = (
		rows: Pick<SimpleRow, "key" | "tonight">[],
		on: boolean,
	) => {
		const changed = rows.filter((row) => row.tonight !== on);
		if (!changed.length) return;
		if (!on) {
			for (const row of changed) toggleNightPick(row.key);
			return;
		}
		night.gate(() => {
			const { offHours, setOffHours } = useNextInLinePrompt.getState();
			if (offHours.picked.length + changed.length > MAX_NIGHT_PICKS) {
				toast.error(`Tonight is full (${MAX_NIGHT_PICKS} tasks at most)`);
				return;
			}
			if (!offHours.enabled) {
				setOffHours({ enabled: true, picksOnly: true });
			}
			for (const row of changed) toggleNightPick(row.key);
		});
	};

	const setWhen = (rows: SimpleRow[], when: SimpleWhen) => {
		for (const row of rows) {
			if (row.tonight) toggleNightPick(row.key);
			if (row.waitingOn) tasks.unwait(row.key);
			useSimpleMode.getState().setWhen(row.key, when);
		}
	};

	return {
		/** The first-use notice about the computer staying awake, and "Ping me when…". */
		dialog: (
			<>
				{night.dialog}
				{pingDialog}
			</>
		),
		pingWhen,
		stopPing,
		done: (rows: SimpleRow[]) => finish(rows, false),
		/** What full Odin calls Drop: off the list, and not work you did. */
		notNeeded: (rows: SimpleRow[]) => finish(rows, true),
		setTonight,
		setWhen,
		showWeek,
		/** Off the list until somebody else did their part, or that day. */
		wait: (rows: SimpleRow[], days: number) => {
			for (const row of rows) {
				if (row.tonight) toggleNightPick(row.key);
				useSimpleMode.getState().setWhen(row.key, null);
				useTaskMeta
					.getState()
					.wait(row.key, "", dayAfter(Date.now(), days), row.title);
			}
		},
		merge: (rows: SimpleRow[]) => {
			const undo = mergeTicked(rows.flatMap((row) => row.item ?? []));
			if (undo)
				toast.success(`Merged ${rows.length} tasks into one`, {
					description: "To split them, right-click the task",
					action: { label: "Undo", onClick: undo },
				});
		},
		/** Off the list until its day, which then beats this "later" (placeOf). */
		remind: (row: SimpleRow, day: string) => {
			const today = dayOf(Date.now());
			const { setDue, markNotified } = useReminders.getState();
			setWhen([row], day > today ? "later" : "today");
			setDue(row.key, day, row.title);
			// You just put it on today: no reminder about it as well.
			if (day <= today) markNotified(row.key, today);
		},
	};
}

export type RowActions = ReturnType<typeof useRowActions>;
