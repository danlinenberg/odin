import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ODIN_HOME_DIR } from "./app-environment";
import { transcriptOf } from "./claude-sessions/claude-sessions";
import {
	briefError,
	cachedBriefs,
	claudePrint,
} from "./claude-sessions/summarize";
import { callService } from "./read-link";

/**
 * A meeting's prep, written on its own for every meeting on Today: no
 * session, no task. Odin gathers what it already has - the agenda, your open
 * sessions' briefs, your tasks that mention the meeting or its people, recent
 * Slack and Gmail, last time's prep for a repeating meeting - and has
 * `claude -p` write a short brief from it.
 */

export interface MeetingPrepAsk {
	/** The meeting occurrence's id. */
	id: string;
	title: string;
	/** Start, epoch ms. */
	start: number;
	/** The agenda, organizer, attendees and the rest, as the launch text has them. */
	details: string;
	/** Everyone in it but you. */
	people: string[];
	/** Your open sessions' Claude ids and titles. */
	sessions: { sessionId: string; title: string }[];
	/** Your tasks that touch the meeting, one line each. */
	tasks: string[];
}

export interface MeetingPrep {
	id: string;
	title: string;
	start: number;
	text: string;
	writtenAt: number;
	/** The meeting's prep instructions it was written with. */
	note?: string;
}

const FILE = join(ODIN_HOME_DIR, "meeting-preps.json");
/** A prep older than this is written again while the meeting is still ahead. */
const STALE_MS = 6 * 60 * 60_000;
/** Preps of meetings longer ago than this are dropped from the file. */
const KEEP_MS = 45 * 24 * 60 * 60_000;

/** Your standing instructions for a meeting's prep, by title, so a repeating meeting keeps them. */
const NOTES_FILE = join(ODIN_HOME_DIR, "meeting-prep-notes.json");

let preps: Record<string, MeetingPrep> | null = null;
let notes: Record<string, string> | null = null;
const inFlight = new Map<string, Promise<MeetingPrep>>();

async function load(): Promise<Record<string, MeetingPrep>> {
	if (preps) return preps;
	preps = await readFile(FILE, "utf8")
		.then((raw) => JSON.parse(raw) as Record<string, MeetingPrep>)
		.catch(() => ({}));
	return preps;
}

async function save(all: Record<string, MeetingPrep>, now: number) {
	for (const [id, prep] of Object.entries(all))
		if (now - prep.start > KEEP_MS) delete all[id];
	await mkdir(dirname(FILE), { recursive: true });
	await writeFile(FILE, JSON.stringify(all), "utf8");
}

async function loadNotes(): Promise<Record<string, string>> {
	if (notes) return notes;
	notes = await readFile(NOTES_FILE, "utf8")
		.then((raw) => JSON.parse(raw) as Record<string, string>)
		.catch(() => ({}));
	return notes;
}

/** The prep instructions you gave for meetings with this title. */
export async function prepNote(title: string): Promise<string> {
	return (await loadNotes())[title] ?? "";
}

/** Keep (or, empty, drop) the prep instructions for meetings with this title. */
export async function setPrepNote(title: string, text: string): Promise<void> {
	const all = await loadNotes();
	if (text.trim()) all[title] = text.trim();
	else delete all[title];
	await mkdir(dirname(NOTES_FILE), { recursive: true });
	await writeFile(NOTES_FILE, JSON.stringify(all), "utf8");
}

/** Whether a prep should be written (again) now. */
export function needsPrep(
	prep: MeetingPrep | undefined,
	start: number,
	now: number,
	note = "",
): boolean {
	if (!prep) return true;
	if (now >= start) return false;
	return now - prep.writtenAt > STALE_MS || (prep.note ?? "") !== note;
}

/** The newest prep of an earlier meeting with the same title: last time's. */
export function lastTime(
	all: Record<string, MeetingPrep>,
	title: string,
	before: number,
): MeetingPrep | null {
	let best: MeetingPrep | null = null;
	for (const prep of Object.values(all))
		if (
			prep.title === title &&
			prep.start < before &&
			(!best || prep.start > best.start)
		)
			best = prep;
	return best;
}

/** Slack's search answer as `name: text` lines, or null. */
export function slackLines(answer: string, cap = 12): string | null {
	const body = answer.replace(/^HTTP \d+\n/, "");
	try {
		const json = JSON.parse(body) as {
			messages?: {
				matches?: {
					username?: string;
					text?: string;
					channel?: { name?: string };
				}[];
			};
		};
		const lines = (json.messages?.matches ?? [])
			.slice(0, cap)
			.map(
				(m) =>
					`- ${m.channel?.name ? `#${m.channel.name} ` : ""}${m.username ?? "?"}: ${(m.text ?? "").replace(/\s+/g, " ").slice(0, 300)}`,
			);
		return lines.length ? lines.join("\n") : null;
	} catch {
		return null;
	}
}

/** Slack messages from the last two weeks about the meeting or with its people. */
async function slackContext(ask: MeetingPrepAsk): Promise<string | null> {
	const queries = [
		ask.title.replace(/[^\p{L}\p{N}\s]/gu, " ").trim(),
		...ask.people.slice(0, 4),
	].filter(Boolean);
	const found = await Promise.all(
		queries.map((q) =>
			callService(
				"slack",
				`search.messages?query=${encodeURIComponent(`${q} after:${dayAgo(14)}`)}&count=8&sort=timestamp`,
			)
				.then((answer) => slackLines(answer, 8))
				.catch(() => null),
		),
	);
	const text = found.filter(Boolean).join("\n");
	return text ? text.slice(0, 6000) : null;
}

/** Recent email from the meeting's people. */
async function gmailContext(ask: MeetingPrepAsk): Promise<string | null> {
	if (!ask.people.length) return null;
	const from = ask.people
		.slice(0, 5)
		.map((p) => `from:"${p.replace(/"/g, "")}"`)
		.join(" OR ");
	const text = await callService(
		"gmail",
		`(${from}) newer_than:14d`,
		"GET",
		undefined,
		{ limit: "8" },
	).catch(() => null);
	if (!text || /isn't connected|^Failed/i.test(text)) return null;
	return text.slice(0, 5000);
}

const dayAgo = (days: number) =>
	new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

const INSTRUCTIONS = `You prepare someone for a meeting they have soon. Below is everything their work tools know that may touch it: the invite, their open work sessions, their tasks, recent Slack and email, and last time's prep when the meeting repeats.
Write a short brief they read in two minutes right before the meeting. Plain text, no markdown headers, no tables. Use these parts, each a line ending in " -" followed by "•" bullets, and leave out a part with nothing real in it:
What it's about -
Where things stand - (the open work and threads that touch this meeting or these people, what is done and what is stuck)
Since last time - (only for a repeating meeting with last time's prep: what moved on its open points)
What to raise or decide -
Rules: use only what is below and never invent facts, names or numbers. Name people as they appear. Skip anything unrelated to the meeting or its people. At most 15 bullets in all, each under 200 characters. When almost nothing is known, say so in one line and list what the agenda asks.`;

function promptBody(
	ask: MeetingPrepAsk,
	briefs: Map<
		string,
		{ goal?: string | null; status?: string | null; next?: string | null }
	>,
	previous: MeetingPrep | null,
	slack: string | null,
	gmail: string | null,
	note = "",
): string {
	const sessions = ask.sessions
		.map((s) => {
			const b = briefs.get(s.sessionId);
			return `- ${s.title}${b?.goal ? ` | goal: ${b.goal}` : ""}${b?.status ? ` | status: ${b.status}` : ""}${b?.next ? ` | next: ${b.next}` : ""}`;
		})
		.join("\n")
		.slice(0, 12000);
	return [
		note &&
			`--- THEIR INSTRUCTIONS FOR THIS MEETING'S PREP (follow them over the default parts above) ---\n${note.slice(0, 3000)}`,
		`--- MEETING ---\n${ask.details.slice(0, 5000)}`,
		sessions && `--- OPEN WORK SESSIONS ---\n${sessions}`,
		ask.tasks.length > 0 &&
			`--- TASKS THAT MENTION IT ---\n${ask.tasks.join("\n").slice(0, 4000)}`,
		slack && `--- SLACK, LAST 2 WEEKS ---\n${slack}`,
		gmail && `--- EMAIL, LAST 2 WEEKS ---\n${gmail}`,
		previous &&
			`--- LAST TIME'S PREP (${new Date(previous.start).toDateString()}) ---\n${previous.text}`,
	]
		.filter(Boolean)
		.join("\n\n");
}

/**
 * The meeting's prep: the kept one while it is fresh, else written now.
 * One write per meeting at a time.
 */
export async function meetingPrep(
	ask: MeetingPrepAsk,
	{
		claudeBin = "claude",
		timeoutMs = 300_000,
		now = Date.now(),
	}: { claudeBin?: string; timeoutMs?: number; now?: number } = {},
): Promise<MeetingPrep> {
	const all = await load();
	const note = await prepNote(ask.title);
	const kept = all[ask.id];
	if (kept && !needsPrep(kept, ask.start, now, note)) return kept;
	const running = inFlight.get(ask.id);
	if (running) return running;
	const work = (async () => {
		const [briefs, slack, gmail] = await Promise.all([
			cachedBriefs().catch(() => new Map()),
			slackContext(ask),
			gmailContext(ask),
		]);
		const body = promptBody(
			ask,
			briefs,
			lastTime(all, ask.title, ask.start),
			slack,
			gmail,
			note,
		);
		const sessionId = randomUUID();
		try {
			const { stdout } = await claudePrint(
				claudeBin,
				[
					"-p",
					`${INSTRUCTIONS}\n\n${body}`,
					"--model",
					"sonnet",
					"--effort",
					"low",
					"--system-prompt",
					"You write short meeting prep briefs from the notes given. Reply with only the brief.",
					"--session-id",
					sessionId,
					"--strict-mcp-config",
					"--mcp-config",
					'{"mcpServers":{}}',
				],
				{ cwd: tmpdir(), timeout: timeoutMs, maxBuffer: 1_000_000 },
			);
			const prep: MeetingPrep = {
				id: ask.id,
				title: ask.title,
				start: ask.start,
				text: stdout.trim(),
				writtenAt: Date.now(),
				...(note && { note }),
			};
			all[ask.id] = prep;
			await save(all, Date.now());
			return prep;
		} catch (error) {
			throw briefError(error, "preparing the meeting");
		} finally {
			const litter = await transcriptOf(sessionId);
			if (litter) await rm(litter.path, { force: true });
		}
	})();
	inFlight.set(ask.id, work);
	try {
		return await work;
	} finally {
		inFlight.delete(ask.id);
	}
}
