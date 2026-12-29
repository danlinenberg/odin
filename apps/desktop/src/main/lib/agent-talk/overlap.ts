import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readOdinConfig, updateOdinConfig } from "lib/trpc/routers/odin-config";
import { ODIN_HOME_DIR } from "main/lib/app-environment";
import { appState } from "main/lib/app-state";
import {
	transcriptOf,
	transcriptTail,
} from "main/lib/claude-sessions/claude-sessions";
import { claudePrint } from "main/lib/claude-sessions/summarize";
import {
	autoTopicsPrompt,
	cleanTopics,
	heldMatches,
	ignoredPrompt,
	isTopicId,
	MIN_AUTO_SESSIONS,
	matchIdFor,
	overlapPrompt,
	parseAutoTopics,
	parseMatches,
	parseRelated,
	plainLine,
	progressOf,
	recentSessions,
	relatedPrompt,
	revealNote,
	type Summary,
	summaryOf,
	topicPrompt,
	topicQuestion,
	topicSummaries,
} from "./overlap-logic";
import { ask, handle, peerName, talkSession, team } from "./peers";

/**
 * Find teammates working on the same thing (Settings on the Agent to
 * agent page): Odins on one team swap a few lines about each open session over
 * the encrypted line (./peers.ts). The Odin that gets them asks Claude
 * whether one of its own sessions works on the same thing, and answers with
 * an opaque match id only. Both people are asked, in Huginn's bubble and the
 * session's bar, with what their session works on and
 * its latest reply, and the question stays until they answer. The session is
 * told nothing before both say yes: a note starts a turn, and it could do
 * nothing with it but repeat its last reply. The agents
 * talk only after both say yes. A "no" stays changeable to a yes later, and
 * is sent only with a reason the user wrote for it.
 *
 * A person also follows topics, in their own words or, until they write any,
 * the areas Odin sees they keep working on: a teammate's session
 * about one is a match too, with the topic in place of a session of mine
 * (its id is the match's paneId). After both yeses my Odin asks their agent
 * about it, as Ask a teammate's agent does.
 */

const RESEND_MS = 6 * 3600_000;
const KEEP_MS = 7 * 24 * 3600_000;
const MAX_SESSIONS = 20;
const MAX_REASON = 300;
/** Odin's own topics are looked at again after this; sooner while there are none, or Claude failed. */
const AUTO_TOPICS_MS = 7 * 24 * 3600_000;
const AUTO_RETRY_MS = 24 * 3600_000;
const AUTO_FAILED_MS = 3600_000;

type MatchState = {
	peer: string;
	/** My session, or the id of the topic I follow (isTopicId). */
	paneId: string;
	/** The topic they follow that my session is about. */
	follows?: string;
	/** Both said yes to a topic of mine: the next tick asks their agent. */
	toAsk?: boolean;
	/** A topic of mine: the conversation where my Odin asked their agent. */
	conversation?: string;
	/** Their session's id on their Odin, so their yes finds this match among several. */
	theirSession?: string;
	/** Filled once they said yes: their summary. */
	theirs?: string;
	/** Their session while the question waits: what it works on, and its latest reply. */
	about?: string;
	progress?: string;
	myYes?: boolean;
	/** When I said it: it holds other questions back only so long. */
	yesAt?: number;
	/** I said no: the bar keeps it, so a yes later still works. */
	myNo?: boolean;
	/** The no came from "Ignore things like this", here or on a match like it. */
	ignored?: boolean;
	/** Why, in my words: sent to them only when I wrote one. */
	noReason?: string;
	/** My reason reached them. */
	noSent?: boolean;
	/** They said no, with this reason. */
	theirNo?: string;
	/** My yes reached them. */
	sent?: boolean;
	told?: boolean;
	/** A conversation already started from it. */
	used?: boolean;
	at: number;
};

interface OverlapState {
	/** Peer key -> hash of my sessions last sent there, and when. */
	sent: Record<string, { hash: string; at: number }>;
	matches: Record<string, MatchState>;
	/** `peer mySession theirSession` pairs already matched once. */
	pairs: Record<string, number>;
	/** What Odin follows for me while I wrote no topics of my own. */
	auto?: { topics: string[]; at: number };
}

const statePath = () => join(ODIN_HOME_DIR, "agent-overlap.json");

/** One copy in memory, shared by the tick and the line's handlers. */
let memory: OverlapState | null = null;
function load(): OverlapState {
	if (memory) return memory;
	try {
		memory = JSON.parse(readFileSync(statePath(), "utf8")) as OverlapState;
		memory.sent ??= {};
		memory.matches ??= {};
		memory.pairs ??= {};
	} catch {
		memory = { sent: {}, matches: {}, pairs: {} };
	}
	return memory;
}

function save(state: OverlapState) {
	const now = Date.now();
	const panes = appState.data.tabsState.panes ?? {};
	// A question waits for its answer: only a settled match, or one whose session is gone, ages out.
	for (const [id, m] of Object.entries(state.matches))
		if ((m.told || !panes[m.paneId]) && m.at < now - KEEP_MS)
			delete state.matches[id];
	for (const [k, at] of Object.entries(state.pairs))
		if (at < now - KEEP_MS) delete state.pairs[k];
	mkdirSync(ODIN_HOME_DIR, { recursive: true });
	writeFileSync(statePath(), JSON.stringify(state), { mode: 0o600 });
}

export const overlapOn = () => readOdinConfig().agentTalk?.on !== false;

/** My open task sessions: remote ones, or every one with `local` (a turn the user asked for). */
function mySessions(local = false): (Summary & { paneId: string })[] {
	const panes = appState.data.tabsState.panes ?? {};
	return recentSessions(
		Object.values(panes).filter(
			(p) => p.odinTaskTitle && !p.completed && (local || talkSession(p)),
		),
		MAX_SESSIONS,
	).map((p) => ({
		id: p.id,
		paneId: p.id,
		summary: summaryOf(p.odinTaskTitle ?? "", p.odinBrief ?? ""),
	}));
}

/** What I follow: my own words, else what Odin picked from my work. */
export function followedTopics(): {
	on: boolean;
	topics: string[];
	auto: boolean;
} {
	const saved = readOdinConfig().agentTalk;
	const auto = !saved?.topics?.length;
	return {
		on: saved?.topicsOn !== false,
		topics: (auto ? load().auto?.topics : saved?.topics) ?? [],
		auto,
	};
}

function myTopics() {
	const { on, topics } = followedTopics();
	return on ? topicSummaries(topics).map((t) => ({ ...t, paneId: t.id })) : [];
}

let picking = false;
let pickFailedAt = 0;
/**
 * Picks my topics from my remote sessions, open and finished: their
 * summaries go to teammates' Odins already, so a topic tells nothing new.
 */
async function pickTopics(): Promise<void> {
	const { on, auto, topics } = followedTopics();
	const at = load().auto?.at ?? 0;
	const age = Date.now() - at;
	if (picking || !on || !auto || !Object.keys(team().peers).length) return;
	if (age < (topics.length ? AUTO_TOPICS_MS : AUTO_RETRY_MS)) return;
	if (Date.now() - pickFailedAt < AUTO_FAILED_MS) return;
	const sessions = recentSessions(
		Object.values(appState.data.tabsState.panes ?? {}).filter(
			(p) => p.odinTaskTitle && talkSession(p),
		),
		2 * MAX_SESSIONS,
	).map((p) => summaryOf(p.odinTaskTitle ?? "", p.odinBrief ?? ""));
	if (sessions.length < MIN_AUTO_SESSIONS) return;
	picking = true;
	try {
		const found = parseAutoTopics(
			await askSonnet(autoTopicsPrompt(sessions, topics)),
		);
		if (!found) throw new Error("unreadable answer");
		const state = load();
		state.auto = { topics: found, at: Date.now() };
		save(state);
	} catch (error) {
		pickFailedAt = Date.now();
		console.warn("[agent-talk] topics", error);
	} finally {
		picking = false;
	}
}

/** My side of a match, while it is still there: an open session, or a topic I follow. */
const mySide = (id: string) =>
	(isTopicId(id) ? myTopics() : mySessions()).find((s) => s.paneId === id);

/** This session already has an open question about that teammate. */
const asked = (state: OverlapState, peer: string, paneId: string) =>
	Object.values(state.matches).some(
		(m) => m.peer === peer && m.paneId === paneId && !m.told,
	);

/** Types a note into my session; a topic has none, and Odin's window asks. */
const deliver = async (paneId: string, text: string) => {
	if (isTopicId(paneId)) return;
	await (await import("./index")).deliver(paneId, text);
};

/** Sonnet's answer to a prompt, with no tools and no transcript left behind. */
export async function askSonnet(prompt: string): Promise<string> {
	const sessionId = randomUUID();
	try {
		const { stdout } = await claudePrint(
			"claude",
			[
				"-p",
				prompt,
				"--model",
				"sonnet",
				"--session-id",
				sessionId,
				"--strict-mcp-config",
				"--mcp-config",
				'{"mcpServers":{}}',
			],
			{ cwd: tmpdir(), timeout: 120_000, maxBuffer: 2_000_000 },
		);
		return stdout;
	} finally {
		const litter = await transcriptOf(sessionId);
		if (litter) await rm(litter.path, { force: true });
	}
}

/** Claude's matches between their sessions and mine; cached, as both sides resend. */
const cache = new Map<string, ReturnType<typeof parseMatches>>();
async function compare(
	theirs: Summary[],
	mine: Summary[],
	promptFor = overlapPrompt,
) {
	if (!theirs.length || !mine.length) return [];
	const prompt = promptFor(theirs, mine);
	const hit = cache.get(prompt);
	if (hit) return hit;
	const out = parseMatches(await askSonnet(prompt), theirs, mine);
	if (cache.size > 200) cache.clear();
	cache.set(prompt, out);
	return out;
}

/** What a match is about: my session, or theirs when a topic of mine matched it. */
function subjectOf(m: MatchState): string {
	if (isTopicId(m.paneId)) return m.about ?? "";
	const pane = appState.data.tabsState.panes?.[m.paneId];
	return summaryOf(pane?.odinTaskTitle ?? "", pane?.odinBrief ?? "");
}

/** The ids of those like something on my ignored list. None when Claude fails: asking beats losing a match. */
async function likeIgnored(items: Summary[]): Promise<Set<string>> {
	const ignored = topicSummaries(readOdinConfig().agentTalk?.ignored ?? []);
	const pairs = await compare(items, ignored, ignoredPrompt).catch((error) => {
		console.warn("[agent-talk] ignored", error);
		return [];
	});
	return new Set(pairs.map((p) => p.theirs));
}

/** My session already started a conversation: a new match joins it instead of starting a pair. */
const hosted = async (paneId: string) =>
	(await import("./index")).hostedConversation(paneId);

/** My side starts the conversation: it already has one, or it is a topic, whose follower always asks. */
const starts = async (paneId: string) =>
	isTopicId(paneId) || !!(await hosted(paneId));

/**
 * Both said yes: tell my session who it is. `starter` opens the conversation,
 * or adds them to the one this session already started.
 */
async function reveal(m: MatchState, starter: boolean) {
	if (m.told || !m.theirs) return;
	m.told = true;
	if (isTopicId(m.paneId)) {
		// Not now: their Odin takes the question as matched only once it handled the yes.
		m.toAsk = starter || undefined;
		return;
	}
	const group = starter ? await hosted(m.paneId) : undefined;
	await deliver(
		m.paneId,
		revealNote(
			peerName(m.peer),
			m.follows
				? `(no session: they follow the topic "${m.follows}")`
				: m.theirs,
			starter,
			group,
		),
	);
}

/** Where a teammate's new conversation goes: the session a mutual yes matched with them. */
export function matchedPane(peer: string): string | undefined {
	const m = Object.values(load().matches).find(
		(m) => m.peer === peer && m.told && !m.used && !isTopicId(m.paneId),
	);
	if (!m) return undefined;
	m.used = true;
	save(load());
	return m.paneId;
}

/**
 * The open sessions of mine a teammate's question is about, once I let their
 * agent ask: every one, on a remote host or on this computer, since I said yes.
 */
export async function relatedPanes(question: string): Promise<string[]> {
	const mine = mySessions(true);
	if (!mine.length) return [];
	return parseRelated(await askSonnet(relatedPrompt(question, mine)), mine);
}

handle("/sessions", async (key, body) => {
	if (!overlapOn()) throw new Error("off");
	const state = load();
	const theirs = (Array.isArray(body.sessions) ? body.sessions : [])
		.filter(
			(s: Summary) =>
				typeof s?.id === "string" && typeof s.summary === "string",
		)
		.slice(0, MAX_SESSIONS)
		.map((s: Summary) => ({
			id: s.id.slice(0, 64),
			summary: s.summary.slice(0, 600),
		}));
	const found = [];
	const { talksWith } = await import("./index");
	const topics = myTopics();
	const [same, about] = await Promise.all([
		compare(theirs, mySessions()),
		compare(theirs, topics, topicPrompt),
	]);
	// Their session closed: nothing left to ask about it.
	for (const [id, m] of Object.entries(state.matches))
		if (
			m.peer === key &&
			isTopicId(m.paneId) &&
			!m.told &&
			!theirs.some((s: Summary) => s.id === m.theirSession)
		)
			delete state.matches[id];
	// A session of mine on the same thing asks already: its topic doesn't ask again.
	const onTopic = about.filter((p) => !same.some((s) => s.theirs === p.theirs));
	const pairs = [...same, ...onTopic];
	const ignored = await likeIgnored(
		pairs.map((p) => ({
			id: `${p.mine} ${p.theirs}`,
			summary:
				(isTopicId(p.mine)
					? theirs.find((s: Summary) => s.id === p.theirs)
					: mySide(p.mine)
				)?.summary ?? "",
		})),
	);
	for (const pair of pairs) {
		const topic = topics.find((t) => t.id === pair.mine)?.summary;
		// Once per session of theirs, whatever the topic is called by then.
		const pairKey = `${key} ${topic ? "topic" : pair.mine} ${pair.theirs}`;
		if (topic && state.pairs[pairKey]) {
			// Still open: keep it known, so an answered topic isn't asked again next week.
			state.pairs[pairKey] = Date.now();
			continue;
		}
		// One question at a time per session; a topic asks about every task on it.
		if (state.pairs[pairKey] || (!topic && asked(state, key, pair.mine)))
			continue;
		// A session already talking with them chose them: that counts as my yes.
		const talking = talksWith(pair.mine, key);
		// Neither of us is asked. Not kept as a pair, so it asks once I take it off the list.
		if (!talking && ignored.has(`${pair.mine} ${pair.theirs}`)) continue;
		state.pairs[pairKey] = Date.now();
		const id = randomBytes(12).toString("hex");
		state.matches[id] = {
			peer: key,
			paneId: pair.mine,
			theirSession: pair.theirs,
			about: theirs.find((s: Summary) => s.id === pair.theirs)?.summary,
			at: Date.now(),
			myYes: talking || undefined,
		};
		// `mine` is opaque: it only keeps them from asking about this pair again.
		found.push({ id, session: pair.theirs, mine: pair.mine, topic });
	}
	save(state);
	return { matches: found };
});

handle("/yes", async (key, body) => {
	const state = load();
	const session = typeof body.session === "string" ? body.session : undefined;
	const id =
		matchIdFor(state.matches, String(body.id), key, session) ??
		(await adoptYes(state, key, String(body.id), session, body.summary));
	const m = id ? state.matches[id] : undefined;
	if (!m || m.peer !== key || typeof body.summary !== "string")
		throw new Error("no such match");
	m.theirs = body.summary.slice(0, 600);
	m.theirNo = undefined;
	const mine = mySide(m.paneId);
	// Their yes completes it only when I said yes too. They start the
	// conversation, unless only my session already has one they can join.
	const mineHosts = await starts(m.paneId);
	const reply =
		m.myYes && mine ? { summary: mine.summary, hosts: mineHosts } : {};
	if (m.myYes) await reveal(m, mineHosts && body.hosts !== true);
	save(state);
	return reply;
});

/**
 * Their yes for a match my Odin never kept: it skipped the pair while my
 * session already talked with them. When exactly one such session works on
 * the same thing as theirs, that conversation was my yes, so the match is
 * that session's. Their Odin may be resending yeses for other sessions too.
 */
async function adoptYes(
	state: OverlapState,
	peer: string,
	id: string,
	session?: string,
	summary?: unknown,
): Promise<string | undefined> {
	if (!session || typeof summary !== "string") return;
	if (!/^[0-9a-f]{24}$/.test(id) || state.matches[id]) return;
	const { talksWith } = await import("./index");
	const talking = mySessions().filter((s) => talksWith(s.paneId, peer));
	if (talking.length !== 1) return;
	const theirs = [{ id: session, summary: summary.slice(0, 600) }];
	if (!(await compare(theirs, talking)).length) return;
	state.matches[id] = {
		peer,
		paneId: talking[0].paneId,
		theirSession: session,
		at: Date.now(),
		myYes: true,
		sent: true,
	};
	return id;
}

/** A teammate said no to a match, with their reason. */
handle("/no", async (key, body) => {
	const state = load();
	const id = matchIdFor(
		state.matches,
		String(body.id),
		key,
		typeof body.session === "string" ? body.session : undefined,
	);
	const m = id ? state.matches[id] : undefined;
	if (!m || m.peer !== key || typeof body.reason !== "string")
		throw new Error("no such match");
	m.theirNo = plainLine(body.reason).slice(0, MAX_REASON);
	save(state);
	return {};
});

/** My matched session's latest reply, from its transcript on this computer. */
async function progressOfPane(paneId: string): Promise<string> {
	const sessionId = appState.data.tabsState.panes?.[paneId]?.claudeSessionId;
	if (!sessionId) return "";
	return progressOf(await transcriptTail({ sessionId }).catch(() => []));
}

/** A teammate's Odin asks what my side of a match works on, while the question waits. */
handle("/about", async (key, body) => {
	const matches = load().matches;
	const id = matchIdFor(
		matches,
		String(body.id),
		key,
		typeof body.session === "string" ? body.session : undefined,
	);
	const m = id ? matches[id] : undefined;
	if (!m || m.peer !== key) throw new Error("no such match");
	const mine = mySide(m.paneId);
	return {
		summary: mine?.summary ?? "",
		progress: await progressOfPane(m.paneId),
	};
});

/**
 * Questions waiting for the user: Huginn's bubble and the session's bar show
 * each until it's answered. `waiting`: the user said yes and the teammate
 * hasn't yet, so the bar says it waits for them. `declined`: the user said
 * no, and the bar keeps it so they can still say yes. The bubble skips both.
 */
export function pendingMatches(): {
	id: string;
	paneId: string;
	about?: string;
	progress?: string;
	/** The topic of mine their session is about: no session of mine is in it. */
	topic?: string;
	/** The topic they follow that my session is about. */
	follows?: string;
	waiting: boolean;
	declined: boolean;
	/** That no is "Ignore things like this". */
	ignored: boolean;
	/** The reason I gave with my no. */
	reason?: string;
	/** Their no, with their reason. */
	theirNo?: string;
}[] {
	const panes = appState.data.tabsState.panes ?? {};
	const held = heldMatches(load().matches);
	return Object.entries(load().matches)
		.filter(
			([id, m]) =>
				!m.told &&
				!held.has(id) &&
				(isTopicId(m.paneId) ? mySide(m.paneId) : panes[m.paneId]),
		)
		.map(([id, m]) => ({
			id,
			paneId: m.paneId,
			topic: isTopicId(m.paneId) ? mySide(m.paneId)?.summary : undefined,
			follows: m.follows,
			// No name: who it is shows only once both said yes.
			waiting: m.myYes === true,
			declined: m.myNo === true,
			ignored: m.ignored === true,
			reason: m.noReason,
			theirNo: m.theirNo,
			about: m.about,
			// Also tidies what an older teammate's Odin sent before it did this itself.
			progress: m.progress && plainLine(m.progress),
		}));
}

/**
 * Where a match I said yes to leads, for the Agent to agent page: no id until
 * both said yes and the first turn is written. Null when no yes of mine stands.
 */
export async function matchConversation(
	id: string,
): Promise<{ id?: string } | null> {
	const m = load().matches[id];
	if (!m?.myYes) return null;
	if (!m.told) return {};
	if (isTopicId(m.paneId)) return { id: m.conversation };
	return {
		id: (await import("./index")).conversationOf(m.paneId, m.peer),
	};
}

/**
 * The user's Connect or No, from Huginn's bubble or the session's bar. A no
 * stays in the bar, so Connect still works later; it reaches them only with
 * a reason (a second no adds or changes the reason). A no while my yes waits
 * for theirs cancels it: their later yes then gets no summary back, so
 * nothing is revealed.
 */
export async function answerMatch(
	id: string,
	yes: boolean,
	reason?: string,
): Promise<void> {
	const state = load();
	const m = state.matches[id];
	if (!m || (yes && m.myYes)) return;
	if (!yes) {
		if (m.myYes) {
			m.myYes = undefined;
			m.sent = undefined;
		}
		m.myNo = true;
		const why = reason && plainLine(reason).slice(0, MAX_REASON);
		if (why && why !== m.noReason) {
			m.noReason = why;
			m.noSent = false;
		}
		save(state);
		if (m.noReason && !m.noSent) await sendNo(id).catch(() => {});
		save(state);
		return;
	}
	m.myNo = undefined;
	m.ignored = undefined;
	m.myYes = true;
	m.yesAt = Date.now();
	save(state);
	await sendYes(id).catch(() => {});
	save(state);
}

/**
 * "Ignore things like this": a no to this match, to the ones like it that wait
 * already, and to every later one. What it is about goes on the ignored list in Settings.
 */
export async function ignoreMatch(id: string): Promise<void> {
	const state = load();
	const m = state.matches[id];
	if (!m) return;
	const saved = readOdinConfig().agentTalk;
	updateOdinConfig({
		agentTalk: {
			...saved,
			// The newest first: a full list drops its oldest.
			ignored: cleanTopics([
				subjectOf(m).split("\n")[0],
				...(saved?.ignored ?? []),
			]),
		},
	});
	m.ignored = true;
	await answerMatch(id, false);
	const waiting = Object.entries(state.matches).filter(
		([, o]) => !o.told && !o.myYes && !o.myNo,
	);
	const like = await likeIgnored(
		waiting.map(([id, o]) => ({ id, summary: subjectOf(o) })),
	);
	// Answered while Claude was reading: that answer stands.
	for (const [id, o] of waiting)
		if (like.has(id) && !o.told && !o.myYes && !o.myNo)
			Object.assign(o, { myNo: true, ignored: true });
	save(state);
}

/** A session asking to answer (action=overlap): only the user answers, in Odin. */
export async function overlapAnswer(
	args: Record<string, unknown>,
): Promise<string> {
	const m = load().matches[String(args.match ?? "")];
	if (!m || m.paneId !== String(args.paneId ?? ""))
		return "No such match for this session.";
	return "Only the user answers this: Odin asks them in Huginn's bubble and this session's bar until they say Connect or No. Leave no action item for it.";
}

async function sendNo(id: string) {
	const m = load().matches[id];
	if (!m?.noReason || !team().peers[m.peer]) return;
	await ask(m.peer, "/no", { id, session: m.paneId, reason: m.noReason });
	m.noSent = true;
}

async function sendYes(id: string) {
	const m = load().matches[id];
	const mine = mySide(m.paneId);
	if (!team().peers[m.peer] || !mine) return;
	const mineHosts = await starts(m.paneId);
	const reply = await ask(m.peer, "/yes", {
		id,
		session: m.paneId,
		summary: mine.summary,
		hosts: mineHosts,
	});
	m.sent = true;
	if (typeof reply.summary === "string") {
		m.theirs = reply.summary.slice(0, 600);
		// I start it, unless only their session already has one I can join.
		await reveal(m, mineHosts || reply.hosts !== true);
	}
}

/**
 * Once a minute: send my sessions to each teammate whose copy is stale, and
 * resend yeses that didn't get through.
 */
export async function overlapTick(): Promise<void> {
	if (!overlapOn()) return;
	const { askMyself, talksWith } = await import("./index");
	// On its own: a slow Claude must not hold up the matches.
	void pickTopics();
	const state = load();
	for (const m of Object.values(state.matches)) {
		const topic = m.toAsk && mySide(m.paneId)?.summary;
		if (!topic || !m.theirs || !team().peers[m.peer]) continue;
		m.toAsk = undefined;
		save(state);
		m.conversation = askMyself(m.peer, topicQuestion(topic, m.theirs));
		save(state);
	}
	const sessions = mySessions();
	const hash = JSON.stringify(sessions.map((s) => [s.id, s.summary]));
	for (const key of Object.keys(team().peers)) {
		const last = state.sent[key];
		if (last && last.hash === hash && Date.now() - last.at < RESEND_MS)
			continue;
		try {
			const reply = await ask(key, "/sessions", {
				sessions: sessions.map(({ id, summary }) => ({ id, summary })),
			});
			state.sent[key] = { hash, at: Date.now() };
			const matches = Array.isArray(reply.matches) ? reply.matches : [];
			const ignored = await likeIgnored(
				matches.map((f) => ({
					id: String(f.id ?? ""),
					summary: sessions.find((s) => s.paneId === f.session)?.summary ?? "",
				})),
			);
			for (const found of matches) {
				const id = String(found.id ?? "");
				const paneId = String(found.session ?? "");
				if (
					!/^[0-9a-f]{24}$/.test(id) ||
					!sessions.some((s) => s.paneId === paneId)
				)
					continue;
				const pairKey = `${key} ${paneId} ${String(found.mine ?? "")}`;
				if (state.pairs[pairKey] || asked(state, key, paneId)) continue;
				state.pairs[pairKey] = Date.now();
				const talking = talksWith(paneId, key);
				const follows =
					typeof found.topic === "string"
						? plainLine(found.topic, 200)
						: undefined;
				state.matches[id] = {
					peer: key,
					paneId,
					theirSession: String(found.mine ?? "") || undefined,
					follows,
					at: Date.now(),
					myYes: talking || undefined,
				};
				// Their Odin asks them already: mine says no without asking me.
				if (!talking && ignored.has(id))
					Object.assign(state.matches[id], { myNo: true, ignored: true });
			}
		} catch {
			// Their Odin is closed, asleep or has this off: try again next minute.
		}
	}
	for (const [id, m] of Object.entries(state.matches))
		if (m.myYes && !m.sent) await sendYes(id).catch(() => {});
		else if (m.myNo && m.noReason && !m.noSent)
			await sendNo(id).catch(() => {});
	// A waiting question shows their session as it is now.
	for (const [id, m] of Object.entries(state.matches)) {
		if (m.myYes || m.myNo || !team().peers[m.peer]) continue;
		try {
			const reply = await ask(m.peer, "/about", { id, session: m.paneId });
			if (typeof reply.summary === "string" && reply.summary)
				m.about = reply.summary.slice(0, 600);
			if (typeof reply.progress === "string")
				m.progress = reply.progress.slice(0, 300);
		} catch {
			// Their Odin is closed, or older than this: keep what we have.
		}
	}
	save(state);
}
