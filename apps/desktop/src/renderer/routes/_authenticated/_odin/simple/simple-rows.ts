import type { SimpleWhen, WhenPick } from "renderer/stores/simple-mode";
import { keepGroupsTogether, type SessionGroup } from "shared/session-group";
import type { PaneStatus } from "shared/tabs-types";
import type { AllItem, Band } from "../all/all-items";
import { dayOf } from "../components/Reminders";

/** Who acts next on an open task. */
export type SimpleStatus = "needs" | "review" | "progress" | "todo";

export type SimplePlace = SimpleWhen | "tonight";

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

/** What its source rated it. A message to you is High on its own, which nobody picked. */
export const sourceRating = (
	item: Pick<AllItem, "ask" | "priority" | "sourcePriority">,
): string | null =>
	item.ask.kind === "asked" || item.ask.kind === "mentioned"
		? null
		: item.sourcePriority !== undefined
			? item.sourcePriority
			: item.priority;

export interface Placed {
	key: string;
	/** High priority: first in its group. */
	high: boolean;
	/** Starred by you: at the top of its group. */
	starred?: boolean;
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

const isToday = (row: Placed) => row.place === "now" || row.place === "today";

/** Whose turn it is: Odin's while it works on a task or will start it tonight. */
export const whoOf = (row: Placed): "You" | "Odin" =>
	row.status === "progress" || row.place === "tonight" ? "Odin" : "You";

const GROUPS: {
	id: string;
	label: string;
	hint: string;
	needsYou?: boolean;
	has: (row: Placed) => boolean;
}[] = [
	{
		id: "needs",
		label: "Needs you",
		hint: "Odin waits for your answer",
		needsYou: true,
		has: (row) => isToday(row) && row.status === "needs",
	},
	{
		id: "finished",
		label: "Finished",
		hint: "check these and mark them as done",
		has: (row) => isToday(row) && row.status === "review",
	},
	{
		id: "progress",
		label: "Odin is working",
		hint: "these come back to you by themselves",
		has: (row) => row.status === "progress",
	},
	{
		id: "todo",
		label: "To do",
		hint: "not started, or paused",
		has: (row) => isToday(row) && row.status === "todo",
	},
	{
		id: "tonight",
		label: "Tonight",
		hint: "Odin starts these by itself",
		has: (row) => row.place === "tonight" && row.status !== "progress",
	},
	{
		id: "later",
		label: "Later",
		hint: "you put these off, some until a day",
		has: (row) => row.place === "later" && row.status !== "progress",
	},
];

/** The list's groups in reading order, empty ones left out: most urgent first in each. */
export function groupsOf<R extends Placed>(
	rows: readonly R[],
): SimpleGroup<R>[] {
	const sorted = [...rows].sort(
		(a, b) =>
			Number(!!b.starred) - Number(!!a.starred) ||
			Number(b.place === "now") - Number(a.place === "now") ||
			Number(b.high) - Number(a.high) ||
			(a.due ?? "9999").localeCompare(b.due ?? "9999") ||
			b.at - a.at,
	);
	return GROUPS.map(({ id, label, hint, needsYou, has }) => ({
		id,
		label,
		hint,
		needsYou: !!needsYou,
		rows: sorted.filter(has),
	})).filter((group) => group.rows.length > 0);
}

export interface FamilyGroup<R> extends SimpleGroup<R> {
	/** Rows whose own group this is: the rest are here to stay with their family. */
	count: number;
	/** Keys of the rows drawn under the parent above them. */
	children: ReadonlySet<string>;
}

type InFamily = Placed & { pane?: { odinGroup?: SessionGroup } };

/**
 * The same groups with each parent session's children right under it, all of
 * them where the most urgent one is. A task on Tonight or Later stays there by
 * itself, and so does a child whose parent is not among these rows.
 */
export function withFamilies<R extends InFamily>(
	groups: readonly SimpleGroup<R>[],
): FamilyGroup<R>[] {
	const cards = groups.flatMap(({ id, rows }) =>
		rows.map((row) => ({
			row,
			status: id,
			family:
				id === "tonight" || id === "later" ? undefined : row.pane?.odinGroup,
		})),
	);
	const led = new Set(
		cards.flatMap(({ family }) => (family?.leader ? [family.name] : [])),
	);
	const placed = keepGroupsTogether(
		cards.map(({ row, status, family }) => ({
			row,
			status,
			pane: {
				id: row.key,
				odinGroup: family && led.has(family.name) ? family : undefined,
			},
		})),
		(status) => groups.findIndex((group) => group.id === status),
	);
	return groups
		.map((group) => {
			const here = placed.filter((card) => card.place === group.id);
			return {
				...group,
				rows: here.map((card) => card.row),
				count: here.filter((card) => card.status === group.id).length,
				children: new Set(
					here
						.filter(({ pane }) => pane.odinGroup && !pane.odinGroup.leader)
						.map((card) => card.row.key),
				),
			};
		})
		.filter((group) => group.rows.length > 0);
}

/** How many children are right under this row. */
export const childCount = <R extends InFamily>(
	group: FamilyGroup<R>,
	{ pane }: R,
): number =>
	pane?.odinGroup?.leader
		? group.rows.filter(
				(row) =>
					group.children.has(row.key) &&
					row.pane?.odinGroup?.name === pane.odinGroup?.name,
			).length
		: 0;

/** The group's rows without the children of folded families, but for those in `keep`. */
export const unfoldedRows = <R extends InFamily>(
	group: FamilyGroup<R>,
	folded: readonly string[],
	keep: (row: R) => boolean,
): R[] =>
	group.rows.filter(
		(row) =>
			!group.children.has(row.key) ||
			!folded.includes(row.pane?.odinGroup?.name ?? "") ||
			keep(row),
	);

/** The row of the parent session that leads this one's group. */
export function parentOf<R extends InFamily>(
	rows: readonly R[],
	row: R | null | undefined,
): R | undefined {
	const group = row?.pane?.odinGroup;
	if (!group || group.leader) return undefined;
	return rows.find(
		({ pane }) => pane?.odinGroup?.leader && pane.odinGroup.name === group.name,
	);
}

/** Everything nobody has started, whichever day it is on, in the list's own order. */
export function backlogOf<R extends Placed & { pane?: unknown }>(
	groups: readonly SimpleGroup<R>[],
): SimpleGroup<R>[] {
	const rows = groups
		.flatMap((group) => group.rows)
		.filter((row) => row.status === "todo" && !row.pane);
	return rows.length === 0
		? []
		: [
				{
					id: "backlog",
					label: "Not started",
					hint: "today, tonight and later together",
					needsYou: false,
					rows,
				},
			];
}

/**
 * The row a task is on: its own, or the one that took it in because it is the
 * same task from another app (a Slack thread about a ticket).
 */
export const rowWith = <
	R extends {
		key: string;
		item?: { also?: readonly { key: string }[] };
	},
>(
	rows: readonly R[],
	key: string,
): R | undefined =>
	rows.find((row) => row.key === key) ??
	rows.find((row) => row.item?.also?.some((copy) => copy.key === key));

/** How many tasks wait on you today: the yellow count beside Tasks. */
export const needsYouCount = (rows: readonly Placed[]): number =>
	rows.filter((row) => row.status === "needs" && isToday(row)).length;
