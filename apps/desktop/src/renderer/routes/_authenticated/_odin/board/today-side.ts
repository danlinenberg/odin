/**
 * The Today page's "Not started yet" list: your tasks that are due soon or late,
 * the top of Up next you have not started yet, and what waits on someone
 * else. Built only from what Tasks already keeps.
 */

/** A task row as the Not started yet list reads it. */
export interface SideRow {
	key: string;
	title: string;
	source: string;
	url: string | null;
	/** Local `YYYY-MM-DD`: your own date over the source's. */
	due: string | null;
	/** A session runs on it now. */
	started: boolean;
}

export interface SideWaiting {
	key: string;
	title: string;
	/** Who or what it waits on. Empty when you didn't say. */
	on: string;
	/** Local `YYYY-MM-DD` it comes back on Up next. */
	until: string;
	url: string | null;
	source: string | null;
	started: boolean;
}

export interface TodaySide {
	due: (SideRow & { daysLeft: number })[];
	upNext: SideRow[];
	waiting: SideWaiting[];
}

/** Due within this many days counts as "due this week". */
export const DUE_SOON_DAYS = 6;
/** How much of Up next Not started yet shows. */
export const UP_NEXT_SHOWN = 5;

/**
 * Due: late or due within the week, nearest first. Up next: the queue's top
 * rows with no session yet and not already listed as due. Waiting: every
 * parked row, the one coming back first on top. A waiting row is never
 * listed as due or up next too.
 */
export function todaySide({
	rows,
	queue,
	waiting,
	daysUntil,
}: {
	rows: SideRow[];
	queue: string[];
	waiting: Record<string, { on: string; until: string; title?: string }>;
	daysUntil: (day: string) => number;
}): TodaySide {
	const byKey = new Map(rows.map((row) => [row.key, row]));
	const parked = new Set(Object.keys(waiting));
	const seenSeries = new Set<string>();
	const due = rows
		.filter((row) => row.due && !parked.has(row.key))
		.map((row) => ({ ...row, daysLeft: daysUntil(row.due as string) }))
		.filter((row) => row.daysLeft <= DUE_SOON_DAYS)
		.sort((a, b) => a.daysLeft - b.daysLeft)
		.filter((row) => {
			// The Calendar feed holds today's and tomorrow's occurrence of a
			// repeating meeting (key `meeting:<uid>@<start>`): list the next one.
			if (row.source !== "Calendar") return true;
			const series = row.key.slice(0, row.key.lastIndexOf("@"));
			if (seenSeries.has(series)) return false;
			seenSeries.add(series);
			return true;
		});
	const listed = new Set(due.map((row) => row.key));
	const upNext = queue
		.map((key) => byKey.get(key))
		.filter(
			(row): row is SideRow =>
				!!row && !row.started && !listed.has(row.key) && !parked.has(row.key),
		)
		.slice(0, UP_NEXT_SHOWN);
	const waitingRows = Object.entries(waiting)
		.map(([key, wait]) => {
			const row = byKey.get(key);
			return {
				key,
				title: row?.title ?? wait.title ?? "A task",
				on: wait.on,
				until: wait.until,
				url: row?.url ?? null,
				source: row?.source ?? null,
				started: row?.started ?? false,
			};
		})
		.sort((a, b) => (a.until < b.until ? -1 : a.until > b.until ? 1 : 0));
	return { due, upNext, waiting: waitingRows };
}

/**
 * What Prepare adds to a meeting's brief: what you asked to check, the
 * sessions to read first, and that the answer is read later, not now.
 * Transcripts are named by path, so a session on another machine is not read.
 */
export function prepGuidelines(
	ask: string,
	sessions: { title: string; sessionId: string }[],
): string {
	return [
		ask.trim(),
		sessions.length > 0 &&
			[
				"Read these sessions of mine first, for context (each transcript is the whole conversation):",
				...sessions.map(
					(session) =>
						`- ${session.title}: ~/.claude/projects/*/${session.sessionId}.jsonl`,
				),
			].join("\n"),
		"I read this right before the meeting, not now: end with a short brief of what you found and what I should raise or decide there. Don't wait on me for anything.",
	]
		.filter(Boolean)
		.join("\n\n");
}

/**
 * The pull requests a Today session line shows: the ones in the session's own
 * repo. Two sessions on one piece of work quote each other's pull request, so
 * each line listed both. A session with none in its repo keeps what it has.
 */
export function ownPullRequests<T extends { repo: string }>(
	prs: T[],
	repo: string,
): T[] {
	const own = prs.filter((pr) => pr.repo.split("/").pop() === repo);
	return own.length > 0 ? own : prs;
}

/** Text cut at its links, so each one can be shown by name: odd parts are urls. */
export function linkParts(text: string): string[] {
	return text.split(/(https?:\/\/[^\s)\]]*[^\s)\].,;:!?])/);
}

/** The task picked after a step down (1) or up (-1); null on an empty page. */
export function moveSelection(
	step: 1 | -1,
	current: number,
	count: number,
): number | null {
	if (count === 0) return null;
	if (current < 0) return 0;
	return Math.min(Math.max(current + step, 0), count - 1);
}
