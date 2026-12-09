import type { AllItem } from "../all/all-items";

/**
 * The rows of Next in line that are not my own tasks (a Slack message I
 * queued, a Jira ticket, a pull request, a Notion row), as the phone's Tasks
 * lists them beside my own: by the row's key, which Start and Done take back.
 * With the Mac away the remote host lists the same rows (phone/host/feeds).
 */
export function phoneSourceTasks(waiting: AllItem[], upNext: string[] = []) {
	return waiting
		.filter((item) => item.source !== "Tasks")
		.map((item) => ({
			id: item.key,
			title: item.title,
			notes: item.body || undefined,
			source: item.source,
			// Its place on Up next, 0 first, as my own tasks say theirs.
			upNext: upNext.includes(item.key) ? upNext.indexOf(item.key) : undefined,
			started: false,
			ran: false,
		}));
}

/** The waiting row the phone named by its key; none for one of my own tasks' ids. */
export const phoneSourceRow = (waiting: AllItem[], id: string) =>
	waiting.find((item) => item.source !== "Tasks" && item.key === id);
