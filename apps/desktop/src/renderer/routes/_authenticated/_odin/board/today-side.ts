/**
 * The Today page's "Not started yet" list: your tasks that are due soon or late,
 * important mail, the top of Up next you have not started yet, and what waits
 * on someone else. Built only from what Tasks already keeps.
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
	/** Mail the triage model says needs your reply or action soon. */
	important?: boolean;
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
	mail: SideRow[];
	upNext: SideRow[];
	waiting: SideWaiting[];
}

/** Due within this many days counts as "due this week". */
export const DUE_SOON_DAYS = 6;
/** How much of Up next Not started yet shows. */
export const UP_NEXT_SHOWN = 5;

/**
 * Due: late or due within the week, nearest first. Mail: important mail no
 * session works on yet, in feed order (newest first). Up next: the queue's top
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
	const dueKeys = new Set(due.map((row) => row.key));
	const mail = rows.filter(
		(row) =>
			row.important &&
			!row.started &&
			!parked.has(row.key) &&
			!dueKeys.has(row.key),
	);
	const listed = new Set([...due, ...mail].map((row) => row.key));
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
	return { due, mail, upNext, waiting: waitingRows };
}

/**
 * What Prepare adds to a meeting's brief: what you asked to check, the
 * sessions to read first, and that the session checks the facts, answers the
 * open questions and ends with a recommendation and a draft to say, read later.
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
		[
			"I read this right before the meeting, not now. Don't wait on me for anything.",
			"Do the homework, don't only summarize: check every number, claim and status in the invite, its threads, docs and these sessions against the code, data and live state you can reach, and correct what is wrong. Answer each open question yourself where it can be found; name the ones only someone in the meeting can answer.",
			"End with what you found, your recommendation on each decision with its one-line reason, and a short draft of what I say or post in the meeting, in my voice.",
		].join(" "),
	]
		.filter(Boolean)
		.join("\n\n");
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

/** A Tasks row as a meeting's prep reads it. */
export interface PrepRow {
	key: string;
	title: string;
	source: string;
	person: string | null;
	details: [string, string][];
	launch: { description: string | null };
	ask: { kind: string; at?: number | null };
}

/** Words in nearly every meeting title, which would match half of Tasks. */
const MEETING_WORDS = new Set([
	"meeting",
	"sync",
	"weekly",
	"daily",
	"monthly",
	"review",
	"call",
	"with",
	"team",
	"standup",
	"update",
	"updates",
	"chat",
	"catch",
]);

/**
 * What Odin writes a meeting's prep from: the invite, everyone in it, your
 * open sessions and the tasks whose title or sender names the meeting's
 * people or shares a word of its title.
 */
export function meetingPrepAsk(
	meeting: PrepRow,
	rows: PrepRow[],
	sessions: { sessionId: string; title: string }[],
) {
	const withWhom =
		meeting.details.find(([label]) => label === "With")?.[1] ?? "";
	const people = [
		...new Set(
			[meeting.person, ...withWhom.split(",")]
				.map((name) => name?.trim() ?? "")
				.filter(Boolean),
		),
	];
	const words = [
		...people
			.filter((name) => !name.includes("@"))
			.map((name) => name.split(/\s+/)[0]),
		...meeting.title.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3),
	]
		.map((w) => w.toLowerCase())
		.filter((w) => !MEETING_WORDS.has(w));
	const tasks = rows
		.filter((row) => row.key !== meeting.key && row.source !== "Calendar")
		.filter((row) => {
			const said = new Set(
				`${row.title} ${row.person ?? ""}`
					.toLowerCase()
					.split(/[^\p{L}\p{N}]+/u),
			);
			return words.some((w) => said.has(w));
		})
		.slice(0, 30)
		.map(
			(row) =>
				`- ${row.source}: ${row.title}${row.person ? ` (${row.person})` : ""}`,
		);
	return {
		id: meeting.key,
		title: meeting.title,
		start: meeting.ask.at ?? 0,
		details: meeting.launch.description ?? meeting.title,
		people,
		sessions,
		tasks,
	};
}
