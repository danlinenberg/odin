import type { SimpleWhen, WhenPick } from "renderer/stores/simple-mode";
import type { PaneStatus } from "shared/tabs-types";
import type { Band } from "../all/all-items";
import { dayOf } from "../components/Reminders";

/** Who acts next on an open task. */
export type SimpleStatus = "needs" | "review" | "progress" | "todo";

export type SimplePlace = SimpleWhen | "tonight";

export type SimpleView = "today" | "tonight" | "later" | "done" | "archive";

export const STATUS_LABEL: Record<SimpleStatus, string> = {
	needs: "Needs you",
	review: "Ready to review",
	progress: "In progress",
	todo: "To do",
};

/** The board's column for a task's session, as who acts next on the task. */
export function statusOf(
	column: PaneStatus | null,
	waitingToStart = false,
): SimpleStatus {
	if (waitingToStart || column === "working") return "progress";
	if (column === "permission" || column === "failed") return "needs";
	return column === "review" ? "review" : "todo";
}

/**
 * Which list a task is on. Tonight's picks first, then a date that came after
 * you last moved the task, then your own pick, then where Odin would put it.
 * A task that needs you is never left on Later unless you put it there.
 */
export function placeOf(row: {
	status: SimpleStatus;
	band: Band;
	pick?: WhenPick;
	tonight: boolean;
	waiting: boolean;
	due: string | null;
	dueNow: boolean;
}): SimplePlace {
	if (row.tonight && row.status !== "progress") return "tonight";
	const cameDue =
		row.dueNow && (!row.pick || (row.due ?? "") > dayOf(row.pick.at));
	if (cameDue) return "now";
	if (row.pick) return row.pick.when;
	if (row.waiting) return "later";
	if (row.status !== "todo" && row.band === "later") return "today";
	return row.band;
}

export interface Placed {
	key: string;
	status: SimpleStatus;
	place: SimplePlace;
	due: string | null;
	at: number;
}

export interface SimpleGroup<R> {
	id: string;
	label: string;
	hint: string;
	/** Yellow: the group is waiting on you. */
	needsYou: boolean;
	rows: R[];
}

const waitsOnYou = (row: Placed) =>
	row.status === "needs" || row.status === "review";

const GROUPS: {
	id: string;
	view: SimpleView;
	label: string;
	hint: string;
	needsYou?: boolean;
	has: (row: Placed) => boolean;
}[] = [
	{
		id: "needs-now",
		view: "today",
		label: "Needs you now",
		hint: "urgent questions and finished work",
		needsYou: true,
		has: (row) => row.place === "now" && waitsOnYou(row),
	},
	{
		id: "todo-now",
		view: "today",
		label: "To do now",
		hint: "new, late or due today",
		has: (row) => row.place === "now" && row.status === "todo",
	},
	{
		id: "needs-today",
		view: "today",
		label: "Needs you today",
		hint: "questions and finished work",
		needsYou: true,
		has: (row) => row.place === "today" && waitsOnYou(row),
	},
	{
		id: "todo-today",
		view: "today",
		label: "To do today",
		hint: "",
		has: (row) => row.place === "today" && row.status === "todo",
	},
	{
		id: "progress",
		view: "today",
		label: "In progress",
		hint: "Odin is working on these",
		has: (row) => row.status === "progress",
	},
	{
		id: "tonight",
		view: "tonight",
		label: "Tonight",
		hint: "Odin starts these on its own",
		has: (row) => row.place === "tonight" && row.status !== "progress",
	},
	{
		id: "needs-later",
		view: "later",
		label: "Needs you",
		hint: "you put these off",
		needsYou: true,
		has: (row) => row.place === "later" && waitsOnYou(row),
	},
	{
		id: "dated",
		view: "later",
		label: "With a date",
		hint: "these come back on their day",
		has: (row) =>
			row.place === "later" && row.status === "todo" && row.due !== null,
	},
	{
		id: "someday",
		view: "later",
		label: "To do",
		hint: "",
		has: (row) =>
			row.place === "later" && row.status === "todo" && row.due === null,
	},
];

/** One view's groups in reading order, empty ones left out. */
export function groupsOf<R extends Placed>(
	rows: readonly R[],
	view: SimpleView,
): SimpleGroup<R>[] {
	const sorted = [...rows].sort(
		(a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || b.at - a.at,
	);
	return GROUPS.filter((group) => group.view === view)
		.map(({ id, label, hint, needsYou, has }) => ({
			id,
			label,
			hint,
			needsYou: !!needsYou,
			rows: sorted.filter(has),
		}))
		.filter((group) => group.rows.length > 0);
}

/** How many tasks wait on you today: the yellow count beside Tasks. */
export const needsYouCount = (rows: readonly Placed[]): number =>
	rows.filter(
		(row) => waitsOnYou(row) && (row.place === "now" || row.place === "today"),
	).length;
