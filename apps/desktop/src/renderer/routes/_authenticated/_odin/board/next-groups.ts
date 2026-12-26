import { type AllItem, bandOf } from "../all/all-items";
import { isDue } from "../components/Reminders";

/** What the column's switch shows. */
export type NextView = "today" | "tonight" | "later";

/** Who acts and when: the headings of Today, then those of Later. */
export type NextGroup = "now" | "today" | "waiting" | "dated" | "any";

export const NEXT_GROUPS: {
	id: NextGroup;
	view: NextView;
	label: string;
	hint: string;
}[] = [
	{
		id: "now",
		view: "today",
		label: "To do now",
		hint: "late, due or just asked",
	},
	{
		id: "today",
		view: "today",
		label: "To do today",
		hint: "asks, reviews, Up next",
	},
	{
		id: "waiting",
		view: "later",
		label: "Waiting for others",
		hint: "back on its day",
	},
	{ id: "dated", view: "later", label: "With a date", hint: "soonest first" },
	{ id: "any", view: "later", label: "Any time", hint: "no date" },
];

/**
 * The one group a task is in. Your own choice wins (parked, or lined up on Up
 * next), then its date, then the same rule as the Tasks page (`bandOf`). A due
 * date of today or before beats Up next: it can't be put off by lining it up.
 */
export function nextGroupOf(
	item: Pick<AllItem, "ask" | "urgency" | "source">,
	{
		due,
		queued,
		parked,
		now,
	}: { due: string | null; queued: boolean; parked: boolean; now: number },
): NextGroup {
	if (parked) return "waiting";
	if (isDue(due, now)) return "now";
	if (queued) return "today";
	if (due) return "dated";
	const band = bandOf(item, false, now);
	return band === "later" ? "any" : band;
}

/** A ticket's or PR's title without its number in front, and the number. */
export function splitTitle(item: Pick<AllItem, "source" | "title">): {
	id: string | null;
	title: string;
} {
	const match =
		item.source === "GitHub" || item.source === "Jira"
			? /^(?:[^\s/]+\/)?([^\s/]+#\d+|[A-Z][A-Z0-9_]*-\d+): (.+)$/s.exec(
					item.title,
				)
			: null;
	return match
		? { id: match[1] ?? null, title: match[2] ?? item.title }
		: { id: null, title: item.title };
}
