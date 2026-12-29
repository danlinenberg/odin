import { toast } from "@odin/ui/sonner";
import {
	canPickForTonight,
	MAX_NIGHT_PICKS,
	toggleNightPick,
	useNextInLinePrompt,
} from "renderer/stores/next-in-line-prompt";
import { type SimpleWhen, useSimpleMode } from "renderer/stores/simple-mode";
import type { AllItem } from "../all/all-items";
import type { TaskRows } from "../all/TaskTable";
import { useNightAgentIntro } from "../board/NightAgentIntro";
import { useDropMany } from "../components/DropHint";
import { dayOf, useReminders } from "../components/Reminders";
import { guardTasksDone } from "../hooks/done-guard";
import { endSession } from "../hooks/useDone";
import type { SimpleRow } from "./use-simple-rows";

/** Whether Odin can start this task by itself tonight. */
export const canRunTonight = (row: SimpleRow): boolean =>
	!!row.item && !row.pane && canPickForTonight(row.item);

/** Done, Archive, When and Run tonight, for one task or every ticked one. */
export function useRowActions(
	tasks: TaskRows,
	showWeek: (from: string) => void,
) {
	const dropMany = useDropMany();
	const night = useNightAgentIntro();

	const finish = (rows: SimpleRow[], archive: boolean) => {
		const items = rows.flatMap((row): AllItem[] =>
			row.item ? [row.item] : [],
		);
		guardTasksDone(items, async () => {
			if (archive) {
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

	const setTonight = (row: Pick<SimpleRow, "key" | "tonight">, on: boolean) => {
		if (row.tonight === on) return;
		if (!on) return toggleNightPick(row.key);
		night.gate(() => {
			const { offHours, setOffHours } = useNextInLinePrompt.getState();
			if (offHours.picked.length >= MAX_NIGHT_PICKS) {
				toast.error(`Tonight is full (${MAX_NIGHT_PICKS} tasks at most)`);
				return;
			}
			if (!offHours.enabled) {
				setOffHours({ enabled: true, picksOnly: true });
			}
			toggleNightPick(row.key);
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
		/** The first-use notice about the computer staying awake. */
		dialog: night.dialog,
		done: (rows: SimpleRow[]) => finish(rows, false),
		archive: (rows: SimpleRow[]) => finish(rows, true),
		setTonight,
		setWhen,
		showWeek,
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
