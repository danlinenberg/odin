/** A task as the board's backlog lists it. The away host sends id, title and notes. */
export interface PhoneTask {
	id: string;
	title: string;
	notes?: string;
	repo?: string;
	/** `YYYY-MM-DD`, the day it's wanted by. */
	due?: string;
	/** Its place on Up next, 0 first. */
	upNext?: number;
	/** 1-3, Low to High; absent reads as Medium. */
	priority?: number;
	/** Where it came from (Slack, Jira, GitHub, Notion); absent on my own tasks. */
	source?: string;
	/** Where the New task box set it to run: true is the remote host. */
	onHost?: boolean;
}

/** Up next in its order, then the rest by priority, High first; ties keep the list's order. */
export function taskSections<T extends PhoneTask>(tasks: T[]) {
	const upNext = tasks
		.filter((task) => task.upNext !== undefined)
		.sort((a, b) => (a.upNext ?? 0) - (b.upNext ?? 0));
	const rest = tasks
		.filter((task) => task.upNext === undefined)
		.sort((a, b) => (b.priority ?? 2) - (a.priority ?? 2));
	return [
		{ key: "upnext", label: "Up next", rows: upNext },
		{ key: "tasks", label: "Tasks", rows: rest },
	].filter((section) => section.rows.length > 0);
}

/** "Overdue", "Today", "Tomorrow", or the day, as the desktop row's chip reads. */
export function dueText(due: string, now: number) {
	const [y = 0, m = 1, d = 1] = due.split("-").map(Number);
	const day = new Date(y, m - 1, d);
	const today = new Date(now);
	today.setHours(0, 0, 0, 0);
	const days = Math.round((day.getTime() - today.getTime()) / 86_400_000);
	if (days < 0) return { text: "Overdue", late: true };
	if (days === 0) return { text: "Today", late: true };
	if (days === 1) return { text: "Tomorrow", late: false };
	return {
		text: day.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
		late: false,
	};
}

/** The id the Mac lists a task by; the remote host lists it by its board key, `task:<id>`. */
export const macTaskId = (id: string) => id.replace(/^task:/, "");

/** A task marked Done on the phone: when, and who was told. Nobody yet inside the Undo window. */
export interface TaskDone {
	at: number;
	told?: "mac" | "host";
}

/** The Mac's window lists a task a beat after it put it away. */
const MAC_HOLD_MS = 10_000;
/** The Mac takes in what the host was told every five minutes (useAwayTasksSync). */
const HOST_HOLD_MS = 10 * 60_000;

/**
 * The backlog without the tasks marked Done here, so no poll brings one back:
 * through the Undo window, then until whoever was told lists it no more. A
 * Done the remote host took stays held until the Mac has it too.
 */
export function withoutDoneTasks<T extends { id: string }>(
	backlog: T[],
	held: Map<string, TaskDone>,
	now: number,
): T[] {
	for (const [id, done] of held)
		if (
			done.told &&
			now - done.at > (done.told === "host" ? HOST_HOLD_MS : MAC_HOLD_MS)
		)
			held.delete(id);
	return held.size
		? backlog.filter((task) => !held.has(macTaskId(task.id)))
		: backlog;
}
