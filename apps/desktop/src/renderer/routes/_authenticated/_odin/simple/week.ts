import { describeCron, nextRun } from "shared/cron";
import { dayAfter } from "../all/task-meta";
import { dayOf } from "../components/Reminders";
import type { Placed } from "./simple-rows";

/** A repeating task on one day of the week. */
interface Run {
	id: string;
	title: string;
	/** Its time, or how often when it runs more than once that day. */
	when: string;
}

/** The day a task is on, or null for one with no date: the list has those. */
const dayOfRow = (row: Placed, today: string): string | null => {
	if (row.status === "progress" || row.place === "tonight") return today;
	if (!row.due) return null;
	return row.due < today ? today : row.due;
};

/** What repeats on each of the next seven days, today first. It looks at every minute: keep the answer. */
export function runsOfWeek(
	repeating: readonly {
		id: string;
		title: string;
		cron?: string;
		paused?: boolean;
	}[],
	now: number,
): Run[][] {
	return Array.from({ length: 7 }, (_, i) => {
		const day = dayAfter(now, i);
		// nextRun starts a minute after the time it gets.
		const from = i ? new Date(`${day}T00:00`).getTime() - 60_000 : now;
		return repeating
			.flatMap(({ id, title, cron, paused }) => {
				const on = (time: Date | null) =>
					time && dayOf(time.getTime()) === day ? time : null;
				const run = cron && !paused && on(nextRun(cron, new Date(from), 1));
				if (!run) return [];
				const again = on(nextRun(cron, run, 1));
				const time = run.toTimeString().slice(0, 5);
				return [{ id, title, time, when: again ? describeCron(cron) : time }];
			})
			.sort((a, b) => a.time.localeCompare(b.time))
			.map(({ time: _, ...run }) => run);
	});
}

/** Today and the next six days, then the tasks with a date after them. */
export function weekOf<R extends Placed>(
	rows: readonly R[],
	now: number,
): { days: { day: string; rows: R[] }[]; after: R[] } {
	const today = dayOf(now);
	const days = Array.from({ length: 7 }, (_, i) => {
		const day = dayAfter(now, i);
		return { day, rows: rows.filter((row) => dayOfRow(row, today) === day) };
	});
	const last = dayAfter(now, 6);
	return {
		days,
		after: rows
			.filter((row) => (dayOfRow(row, today) ?? "") > last)
			.sort((a, b) => (a.due ?? "").localeCompare(b.due ?? "")),
	};
}
