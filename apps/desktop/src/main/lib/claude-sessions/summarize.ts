import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execWithShellEnv } from "lib/trpc/routers/workspaces/utils/shell-env";
import { type BriefUrgency, latestReply } from "shared/latest-reply";
import { TAG_VOCABULARY } from "shared/odin-tags";
import { activePlanLimit } from "../remote-host/api-key-fallback";
import {
	parseTranscript,
	summarizeTranscript,
	type TranscriptMessage,
	transcriptOf,
} from "./claude-sessions";

/**
 * A written brief of a session: what it's for, where it got to, what it wants
 * from you. Pasting raw transcript excerpts into the panel did not work - the
 * opening prompt is a wall of whatever language it was written in, and the last
 * assistant turn is 300 words of markdown. You have to actually read it to know
 * anything, which is the problem the panel exists to solve.
 *
 * So a model writes it. `claude -p` is already on every machine that runs this
 * app and carries its own auth, which no API-key path would.
 *
 * execWithShellEnv, not execFile: launched from the Dock, a macOS GUI app gets a
 * minimal PATH with no `claude` in it.
 */

export interface WrittenBrief {
	/** A card-sized name for the session - what it's about, not its first line. */
	title: string | null;
	/** The session's main objective. */
	goal: string | null;
	/** What the session did about it - found, changed, shipped. */
	done: string | null;
	status: string | null;
	next: string | null;
	/** Board tags, always from TAG_VOCABULARY. Empty when the model offered none. */
	tags: string[];
	/** A TL;DR of the agent's latest reply - the chat view's short version of it. */
	last: string | null;
	/** Whether that reply wants something from you. Null when the model didn't say. */
	urgency: BriefUrgency | null;
	/**
	 * When the reply LAST describes was written - its transcript timestamp. A
	 * newer reply makes LAST stale, and a stale TL;DR is a wrong one. Set by
	 * writeBrief, not the model.
	 */
	replyAt?: string | null;
	/**
	 * Where the task stands, explained in Markdown to someone who lost the
	 * thread: Sum it up shows it. Missing on a brief from before it.
	 */
	explain?: string | null;
	/** Set when the model ran but didn't answer in the shape we asked for. */
	raw: string | null;
}

/**
 * The tags the model may hand out - shared with the board, which shows and
 * filters by exactly this list. Closed on purpose: let it invent its own and
 * you get refactor/refactoring/refactors as three pills matching a third of
 * the cards each.
 */
export { TAG_VOCABULARY };

const BRIEF_TAGS: string[] = TAG_VOCABULARY.filter(
	(tag) => tag !== "automation" && tag !== "auto-started",
);

/** Enough to place a card, few enough to read at a glance on one. */
const MAX_TAGS = 2;

/** A card is one line wide - a longer title is just truncated on screen. */
const TITLE_CAP = 60;

/** Longest single turn we feed the model. Enough for a report, not a diff. */
const TURN_CAP = 1200;
/** How many recent turns describe "where it's at" without burying it. */
const RECENT_TURNS = 14;
/** The human's first replies - where the opening request gets pinned down. */
const EARLY_ASKS = 4;
/** The latest reply goes in whole, so LAST can sum up its middle too. */
const LATEST_CAP = 5000;

/**
 * The conversation, compressed to what a brief needs: the ask, then the recent
 * back-and-forth. Long turns lose their middle rather than their end - an
 * assistant turn puts its conclusion last.
 */
export function digest({
	title,
	prompt,
	messages,
}: {
	title: string | null;
	prompt: string | null;
	messages: TranscriptMessage[];
}): string {
	const clip = (text: string) =>
		text.length <= TURN_CAP
			? text
			: `${text.slice(0, TURN_CAP * 0.4)}\n…\n${text.slice(-TURN_CAP * 0.6)}`;
	const recent = messages
		.slice(-RECENT_TURNS)
		.map((m) => `[${m.role === "user" ? "HUMAN" : "AGENT"}] ${clip(m.text)}`)
		.join("\n\n");
	// The objective is often set in the human's first replies ("AWS, no Vercel,
	// run it on Claude and ChatGPT"), not the opening ping - and a long session
	// pushes those out of the recent turns. [0] is the opening request itself.
	const early = messages
		.slice(1, -RECENT_TURNS)
		.filter((m) => m.role === "user")
		.slice(0, EARLY_ASKS)
		.map((m) => `- ${m.text.slice(0, 300)}`)
		.join("\n");
	const latest = latestReply(messages);
	return [
		title ? `TITLE: ${title}` : null,
		prompt ? `OPENING REQUEST:\n${prompt.slice(0, 1500)}` : null,
		early ? `HUMAN'S FIRST FOLLOW-UPS:\n${early}` : null,
		`RECENT TURNS (oldest first):\n${recent}`,
		latest && latest.text.length > TURN_CAP
			? `LATEST AGENT REPLY (in full):\n${latest.text.slice(0, LATEST_CAP)}`
			: null,
	]
		.filter(Boolean)
		.join("\n\n");
}

const INSTRUCTIONS = `You are briefing an engineer who is about to open an in-progress agent session and needs to understand it in ten seconds.

Reply with EXACTLY eight lines, then the EXPLAIN block, and nothing else. No code fences, no preamble, and no markdown in the eight lines:
TITLE: <under 60 characters - a name for this session, as a human would title the task. No trailing period.>
GOAL: <one sentence - the main objective of this whole session: the outcome the human wants, read from the OPENING REQUEST and the HUMAN'S FIRST FOLLOW-UPS. Never the latest step or the current blocker - that is STATUS.>
DONE: <one or two sentences - what this session actually did about it: what it found, changed, shipped. Name the files, PRs, numbers.>
STATUS: <one short sentence, under 120 characters - where it stands right now: what's shipped, what's blocked, what's waiting. The latest state, not the history.>
NEXT: <one sentence addressed to the engineer - never to the agent - starting with a verb: the one thing they have to do now (answer the prompt on screen, review a diff, decide X, merge the PR). If nothing is needed from them, say "Nothing -" and why.>
TAGS: <1-3 comma-separated tags describing the work, chosen ONLY from this list: ${BRIEF_TAGS.join(", ")}>
LAST: <a TL;DR of the AGENT's LATEST reply only (the last AGENT turn), not the whole session: one to three short sentences on this one line. Only what the agent did or found. Never repeat its asks, action items or next steps - the app shows those on their own. Keep the names, numbers, PR numbers and file names. Copy any URL whole, with its https://.>
URGENCY: <needs-you if that latest reply asks the engineer to decide, answer, approve, run or check something; otherwise fyi>
EXPLAIN:
<Markdown over as many lines as it needs, under 220 words, for the engineer who opened this task and says "I don't follow, explain it to me". Write it as you would tell a smart colleague who never saw the work:
- Open with one or two sentences: who wants what, and why. If something is needed from the engineer, say how many things.
- Then each thing asked, or each thing done when nothing is asked, as a bold numbered line ("**1. The client ID, so Alex can test**") with one to three "- " bullets under it: what it is and why it is needed, as far as the session says. With only one thing, skip the number and use plain sentences.
- Then, only if the session shows one, a paragraph starting "**The problem:**" with a catch or risk that is still open, in terms of what would happen to whom. A bug already fixed is not one.
- Then, only if the engineer has to decide and the agent recommended something, a paragraph starting "**What I suggest:**" with that recommendation and what it costs. Never make up a recommendation.
Short everyday words. Say what a technical term does instead of only naming it. No headings, no tables, no file paths or commit names unless the engineer must open them. Every reason, cause and effect must be stated in the session: a gap is better than a guess, so cut any sentence you can't point to there. Call the engineer "you", the agent "Odin", and any other person "they" unless the session states their pronouns.>

Rules:
- Always answer in English, even when the conversation is in another language.
- Be concrete: name the files, numbers, PRs, decisions. No filler, no "the user asked".
- Under 200 characters per line, LAST under 320. EXPLAIN has its own limit above.
- TITLE names the subject - the user, bug, feature or PR - never the medium. If the session hasn't yet said what it's about (the request is only a link or an image), leave TITLE empty rather than write "Slack thread investigation" or "Review PR": the card keeps the first title it gets.
- TAGS: never invent a tag outside the list. Pick the fewest that fit; if none fit, leave the line empty.`;

/** Pull the labelled lines and the EXPLAIN block back out; tolerate a chatty model. */
export function parseBrief(text: string): WrittenBrief {
	// EXPLAIN is free text to the end, so a "Status:" in it is never read as a field.
	const [lines = "", ...rest] = text.split(/^[ \t]*\**EXPLAIN\**[ \t]*:\**/im);
	const explain = rest.join("").trim() || null;
	// [ \t], not \s: an empty "TITLE:" line must not read on into "GOAL: ...".
	const field = (label: string) =>
		lines
			.match(
				new RegExp(`^[ \\t]*\\**${label}\\**[ \\t]*:[ \\t]*(.+)$`, "im"),
			)?.[1]
			?.trim() || null;
	// Models like to wrap a title in quotes and end it with a full stop; a card
	// is one line wide, so what's left is cut to fit rather than by CSS.
	const title =
		(field("TITLE") ?? "")
			.replace(/^["']|["'.]+$/g, "")
			.trim()
			.slice(0, TITLE_CAP)
			.trim() || null;
	const goal = field("GOAL");
	const done = field("DONE");
	const status = field("STATUS");
	const next = field("NEXT");
	// Anything off the list is dropped rather than corrected: a model that
	// answered "frontend" meant something, but not something the pills know.
	const allowed = new Set(BRIEF_TAGS);
	const tags = [
		...new Set(
			(field("TAGS") ?? "")
				.split(",")
				.map((tag) => tag.trim().toLowerCase().replace(/^#/, ""))
				.filter((tag) => allowed.has(tag)),
		),
	].slice(0, MAX_TAGS);
	return {
		title,
		goal,
		done,
		status,
		next,
		tags,
		last: field("LAST"),
		urgency: urgencyOf(field("URGENCY")),
		explain,
		raw:
			title || goal || status || next
				? null
				: text.trim().slice(0, 600) || null,
	};
}

/** "needs-you", "Needs you", "NEEDS_YOU" - and anything else is no answer. */
function urgencyOf(value: string | null): BriefUrgency | null {
	const word = value?.toLowerCase().replace(/[^a-z]/g, "");
	return word === "needsyou" ? "needs-you" : word === "fyi" ? "fyi" : null;
}

/**
 * execFile's error message is "Command failed: <cmd> <args>" - and the args are
 * this whole prompt, transcript included, so the panel showed a page of our own
 * instructions with the actual reason cut off at the bottom. Say why instead.
 */
export function briefError(error: unknown, doing = "writing the brief"): Error {
	const e = error as {
		code?: unknown;
		killed?: boolean;
		signal?: string | null;
		stderr?: string;
		stdout?: string;
	};
	if (e?.code === "ENOENT") return new Error("claude CLI not found on PATH");
	if (e?.killed || e?.signal === "SIGTERM")
		return new Error(`claude -p timed out ${doing}`);
	const said = (e?.stderr || e?.stdout || "").trim().split("\n").pop()?.trim();
	const exit = typeof e?.code === "number" ? ` (exit ${e.code})` : "";
	return new Error(
		`claude -p failed${exit}${said ? `: ${said.slice(0, 200)}` : ""}`,
	);
}

/**
 * `claude -p` on the Claude plan. An ANTHROPIC_API_KEY exported from the shell
 * wins over the plan, and a stale one fails every call with "Invalid API key",
 * so the first run leaves it out. Only when that run fails while claude-auto
 * has the plan out at its limit does it go again with the key.
 * Runs with no hooks and no tools.
 */
export async function claudePrint(
	claudeBin: string,
	promptArgs: string[],
	options: Omit<Parameters<typeof execWithShellEnv>[2], "unsetEnv">,
): Promise<{ stdout: string; stderr: string }> {
	// Text in, text out: the user's hooks (SessionStart and the rest) cost ~20s a
	// call and can eat the timeout. Hooks go off only with tools off, since some
	// hooks guard tools.
	const args = [
		...promptArgs,
		"--settings",
		'{"disableAllHooks":true}',
		"--tools",
		"",
	];
	try {
		return await execWithShellEnv(claudeBin, args, {
			...options,
			unsetEnv: ["ANTHROPIC_API_KEY"],
		});
	} catch (error) {
		if (!activePlanLimit()) throw error;
		return execWithShellEnv(claudeBin, args, options);
	}
}

interface CacheEntry {
	mtimeMs: number;
	writtenAt: number;
	brief: WrittenBrief;
	/** Which set of questions the model was asked. */
	version?: number;
}

/**
 * Bump when the brief gains a field or its questions change, so entries written before it are rewritten
 * instead of served forever - a title-less brief on an idle session would
 * otherwise never be asked for its title.
 */
const BRIEF_VERSION = 7;

/** Survives restarts, so reopening the app doesn't re-summarise everything. */
export function defaultCachePath(): string {
	return join(homedir(), ".odin", "session-briefs.json");
}

const CACHE_MAX = 200;
/**
 * A brief costs ~15s of model time, so a busy session is not re-summarised on
 * every keystroke it writes - only once its transcript has moved AND the last
 * brief has gone cold. The panel's turn count and last-activity line come
 * straight from the transcript, so they stay live regardless.
 */
const REFRESH_AFTER_MS = 5 * 60_000;

// One store, loaded from disk on first use and rewritten after each new brief.
// Reloads if a different path is asked for, which is all the tests need.
const store: { path: string | null; entries: Map<string, CacheEntry> } = {
	path: null,
	entries: new Map(),
};

async function load(path: string): Promise<Map<string, CacheEntry>> {
	if (store.path === path) return store.entries;
	store.path = path;
	store.entries = new Map();
	try {
		const parsed = JSON.parse(await readFile(path, "utf-8")) as Record<
			string,
			CacheEntry
		>;
		for (const [id, entry] of Object.entries(parsed)) {
			if (entry?.brief) store.entries.set(id, entry);
		}
	} catch {
		// no cache yet, or it's corrupt - either way, start empty
	}
	return store.entries;
}

async function save(path: string): Promise<void> {
	try {
		await mkdir(dirname(path), { recursive: true });
		await writeFile(
			path,
			JSON.stringify(Object.fromEntries(store.entries), null, 0),
		);
	} catch {
		// a cache we can't persist is still a cache
	}
}

/** Briefs already written, by session id - read only, never writes one. */
export async function cachedBriefs(
	cachePath = defaultCachePath(),
): Promise<Map<string, WrittenBrief>> {
	const entries = await load(cachePath);
	return new Map([...entries].map(([id, entry]) => [id, entry.brief]));
}

/** One run per session at a time - the panel polls, and a spawn takes ~15s. */
const inFlight = new Map<string, Promise<WrittenBrief>>();

export async function writeBrief({
	sessionId,
	claudeBin = "claude",
	timeoutMs = 90_000,
	root,
	cachePath = defaultCachePath(),
	now = Date.now(),
	settled = false,
}: {
	sessionId: string;
	claudeBin?: string;
	timeoutMs?: number;
	root?: string;
	cachePath?: string;
	now?: number;
	/** The session stopped working, so the throttle that spares a busy one
	 *  would only hold back its final brief. */
	settled?: boolean;
}): Promise<WrittenBrief & { cached: boolean; writtenAt: number }> {
	const file = await transcriptOf(sessionId, root);
	if (!file) throw new Error("No transcript on this machine for that session");

	const cache = await load(cachePath);
	const hit = cache.get(sessionId);
	if (
		hit?.version === BRIEF_VERSION &&
		(hit.mtimeMs === file.mtimeMs ||
			// A brief with no title was written too early to say anything (a launch
			// with only an image); don't make the card wait five minutes for another.
			(!settled && !!hit.brief.title && now - hit.writtenAt < REFRESH_AFTER_MS))
	) {
		return { ...hit.brief, cached: true, writtenAt: hit.writtenAt };
	}

	const running = inFlight.get(sessionId);
	if (running) {
		const brief = await running;
		return {
			...brief,
			cached: true,
			writtenAt: cache.get(sessionId)?.writtenAt ?? now,
		};
	}

	const work = (async () => {
		const jsonl = await readFile(file.path, "utf-8");
		const { aiTitle, prompt } = summarizeTranscript(jsonl);
		const messages = parseTranscript(jsonl);
		const body = digest({ title: aiTitle, prompt, messages });
		// `claude -p` files a transcript of its own for every run, and this one runs
		// on every card, forever - Task History filled up with thousands of
		// one-message "sessions" nobody started. Name the session so its transcript
		// can be deleted again; it is a function call, not a conversation.
		const briefSessionId = randomUUID();
		let stdout: string;
		try {
			({ stdout } = await claudePrint(
				claudeBin,
				[
					"-p",
					`${INSTRUCTIONS}\n\n--- SESSION ---\n${body}`,
					"--model",
					"haiku",
					"--session-id",
					briefSessionId,
					// No MCP servers and no project context: this is a summarising call,
					// and loading either costs seconds and can hang on a broken server.
					"--strict-mcp-config",
					"--mcp-config",
					'{"mcpServers":{}}',
				],
				{ cwd: tmpdir(), timeout: timeoutMs, maxBuffer: 1_000_000 },
			));
		} catch (error) {
			throw briefError(error);
		} finally {
			// Also on failure: a timed-out run leaves the same litter behind.
			const litter = await transcriptOf(briefSessionId, root);
			if (litter) await rm(litter.path, { force: true });
		}
		const brief = {
			...parseBrief(stdout),
			replyAt: latestReply(messages)?.at ?? null,
		};
		if (cache.size >= CACHE_MAX) cache.clear();
		cache.set(sessionId, {
			mtimeMs: file.mtimeMs,
			writtenAt: now,
			brief,
			version: BRIEF_VERSION,
		});
		await save(cachePath);
		return brief;
	})();

	inFlight.set(sessionId, work);
	try {
		return { ...(await work), cached: false, writtenAt: now };
	} finally {
		inFlight.delete(sessionId);
	}
}

/**
 * Write briefs for sessions nobody has opened yet, one at a time in the
 * background - so the panel is already filled in when you click a card instead
 * of starting a 15s model call at the moment you want to read it.
 */
type WarmOptions = Omit<Parameters<typeof writeBrief>[0], "sessionId">;

// Each entry carries the options it was queued with: the queue is global, so a
// session pushed while another caller's drain is in flight would otherwise be
// written with that caller's paths and binary.
const queue: { sessionId: string; options: WarmOptions }[] = [];
// Queued OR currently running. `queue` alone can't answer that: pump() shifts an
// id off before writeBrief has registered it as in-flight, and the board re-fires
// into exactly that gap.
const warming = new Set<string>();
let pumping = false;

export async function warmBriefs(
	sessionIds: string[],
	options: WarmOptions = {},
	/** Sessions that stopped working - written now, not five minutes on. */
	settled: string[] = [],
): Promise<{
	queued: number;
	tags: Record<string, string[]>;
	titles: Record<string, string>;
	/** Each brief's STATUS line - the session list shows it under the title. */
	statuses: Record<string, string>;
	/** Each brief's URGENCY, with the reply it judged - only good while that's the latest. */
	urgencies: Record<string, { urgency: BriefUrgency; replyAt: string }>;
}> {
	let queued = 0;
	for (const id of sessionIds) {
		if (!id) continue;
		const stopped = settled.includes(id);
		if (warming.has(id)) {
			// It stopped while waiting its turn - don't let the queued write throttle.
			const waiting = queue.find((entry) => entry.sessionId === id);
			if (waiting && stopped)
				waiting.options = { ...waiting.options, settled: true };
			continue;
		}
		warming.add(id);
		queue.push({
			sessionId: id,
			options: stopped ? { ...options, settled: true } : options,
		});
		queued++;
	}
	void pump();
	// The tags and titles of whatever is already written. The board asks on a
	// timer, so a session queued by this call reports its own on a later one -
	// which beats a second channel just to push three words back to a card.
	const cache = await load(options.cachePath ?? defaultCachePath());
	const tags: Record<string, string[]> = {};
	const titles: Record<string, string> = {};
	const statuses: Record<string, string> = {};
	const urgencies: Record<string, { urgency: BriefUrgency; replyAt: string }> =
		{};
	for (const id of sessionIds) {
		const brief = cache.get(id)?.brief;
		const cached = brief?.tags?.filter((tag) => BRIEF_TAGS.includes(tag));
		if (cached?.length) tags[id] = cached;
		if (brief?.title) titles[id] = brief.title;
		if (brief?.status) statuses[id] = brief.status;
		if (brief?.urgency && brief.replyAt)
			urgencies[id] = { urgency: brief.urgency, replyAt: brief.replyAt };
	}
	return { queued, tags, titles, statuses, urgencies };
}

async function pump(): Promise<void> {
	if (pumping) return;
	pumping = true;
	try {
		while (queue.length > 0) {
			const next = queue.shift();
			if (!next) continue;
			const { sessionId, options } = next;
			try {
				// A cache hit costs one stat, so re-warming a quiet session is free.
				await writeBrief({ ...options, sessionId });
			} catch {
				// no transcript, no claude, model failed - the panel will say so
			} finally {
				// Re-warmable next round; writeBrief's own throttle stops the waste.
				warming.delete(sessionId);
			}
		}
	} finally {
		pumping = false;
	}
}
