import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readOdinConfig } from "lib/trpc/routers/odin-config";
import { ODIN_HOME_DIR } from "main/lib/app-environment";
import { appState } from "main/lib/app-state";
import {
	transcriptOf,
	transcriptTail,
} from "main/lib/claude-sessions/claude-sessions";
import { claudePrint } from "main/lib/claude-sessions/summarize";
import {
	askNote,
	matchIdFor,
	overlapPrompt,
	parseMatches,
	plainLine,
	progressOf,
	recentSessions,
	revealNote,
	type Summary,
	summaryOf,
} from "./overlap-logic";
import { ask, handle, peerName, talkSession, team } from "./peers";

/**
 * Find teammates working on the same thing (Settings > Remote > Agent to
 * agent): Odins on one team swap a few lines about each open session over
 * the encrypted line (./peers.ts). The Odin that gets them asks Claude
 * whether one of its own sessions works on the same thing, and answers with
 * an opaque match id only. Both people are asked, in Huginn's bubble and the
 * session's bar, with what their session works on and
 * its latest reply, and the question stays until they answer. The agents
 * talk only after both say yes. A "no" stays changeable to a yes later, and
 * is sent only with a reason the user wrote for it.
 */

const RESEND_MS = 6 * 3600_000;
const KEEP_MS = 7 * 24 * 3600_000;
const MAX_SESSIONS = 20;
const MAX_REASON = 300;

type MatchState = {
	peer: string;
	paneId: string;
	/** Their session's id on their Odin, so their yes finds this match among several. */
	theirSession?: string;
	/** Filled once they said yes: their summary. */
	theirs?: string;
	/** Their session while the question waits: what it works on, and its latest reply. */
	about?: string;
	progress?: string;
	myYes?: boolean;
	/** I said no: the bar keeps it, so a yes later still works. */
	myNo?: boolean;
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

/** This session already has an open question about that teammate. */
const asked = (state: OverlapState, peer: string, paneId: string) =>
	Object.values(state.matches).some(
		(m) => m.peer === peer && m.paneId === paneId && !m.told,
	);

const deliver = async (paneId: string, text: string) =>
	(await import("./index")).deliver(paneId, text);

/** Claude's matches between their sessions and mine; cached, as both sides resend. */
const cache = new Map<string, ReturnType<typeof parseMatches>>();
async function compare(theirs: Summary[], mine: Summary[]) {
	if (!theirs.length || !mine.length) return [];
	const prompt = overlapPrompt(theirs, mine);
	const hit = cache.get(prompt);
	if (hit) return hit;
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
		const out = parseMatches(stdout, theirs, mine);
		if (cache.size > 200) cache.clear();
		cache.set(prompt, out);
		return out;
	} finally {
		const litter = await transcriptOf(sessionId);
		if (litter) await rm(litter.path, { force: true });
	}
}

/** The conversation my session started, if any: a new match joins it instead of starting a pair. */
const hosted = async (paneId: string) =>
	(await import("./index")).hostedConversation(paneId);

/**
 * Both said yes: tell my session who it is. `starter` opens the conversation,
 * or adds them to the one this session already started.
 */
async function reveal(m: MatchState, starter: boolean) {
	if (m.told || !m.theirs) return;
	m.told = true;
	const group = starter ? await hosted(m.paneId) : undefined;
	await deliver(
		m.paneId,
		revealNote(peerName(m.peer), m.theirs, starter, group),
	);
}

/** Where a teammate's new conversation goes: the session a mutual yes matched with them. */
export function matchedPane(peer: string): string | undefined {
	const m = Object.values(load().matches).find(
		(m) => m.peer === peer && m.told && !m.used,
	);
	if (!m) return undefined;
	m.used = true;
	save(load());
	return m.paneId;
}

/**
 * A teammate's agent started a conversation no match points at: the open
 * session of mine on the same thing, once I let it in in Odin's window.
 * Their user asked for it (`manual`): a session on this computer counts too.
 * Undefined puts it on my task list instead.
 */
export async function paneForTurn(
	name: string,
	text: string,
	manual = false,
): Promise<string | undefined> {
	const [hit] = await compare(
		[{ id: "turn", summary: text.slice(0, 600) }],
		mySessions(manual),
	);
	if (!hit) return undefined;
	const { GSD_ASK_MS } = await import("main/lib/gsd-guard");
	const { askRenderer } = await import("main/lib/notifications/server");
	const answer = await askRenderer(
		"gsd-approve",
		{
			paneId: hit.mine,
			question: `may be what ${name}'s agent wants to talk about. Let it into this session?`,
			what: `${name}'s agent says: ${text.slice(0, 300)}`,
			noAnswer: "it goes on your task list instead.",
		},
		GSD_ASK_MS,
	).catch(() => "");
	return answer === "allow" ? hit.mine : undefined;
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
	for (const pair of await compare(theirs, mySessions())) {
		const pairKey = `${key} ${pair.mine} ${pair.theirs}`;
		if (state.pairs[pairKey] || asked(state, key, pair.mine)) continue;
		state.pairs[pairKey] = Date.now();
		const id = randomBytes(12).toString("hex");
		// A session already talking with them chose them: that counts as my yes.
		const talking = talksWith(pair.mine, key);
		state.matches[id] = {
			peer: key,
			paneId: pair.mine,
			theirSession: pair.theirs,
			about: theirs.find((s: Summary) => s.id === pair.theirs)?.summary,
			at: Date.now(),
			myYes: talking || undefined,
		};
		// `mine` is opaque: it only keeps them from asking about this pair again.
		found.push({ id, session: pair.theirs, mine: pair.mine });
		if (!talking) await deliver(pair.mine, askNote());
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
	const mine = mySessions().find((s) => s.paneId === m.paneId);
	// Their yes completes it only when I said yes too. They start the
	// conversation, unless only my session already has one they can join.
	const mineHosts = !!(await hosted(m.paneId));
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
	await deliver(
		m.paneId,
		`Odin: the teammate who may be working on the same thing said no to connecting your agents for now: "${m.theirNo}". They can still say yes later. Who it is stays hidden.`,
	);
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
	const mine = mySessions().find((s) => s.paneId === m.paneId);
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
	waiting: boolean;
	declined: boolean;
	/** The reason I gave with my no. */
	reason?: string;
	/** Their no, with their reason. */
	theirNo?: string;
}[] {
	const panes = appState.data.tabsState.panes ?? {};
	return Object.entries(load().matches)
		.filter(([, m]) => !m.told && panes[m.paneId])
		.map(([id, m]) => ({
			id,
			paneId: m.paneId,
			// No name: who it is shows only once both said yes.
			waiting: m.myYes === true,
			declined: m.myNo === true,
			reason: m.noReason,
			theirNo: m.theirNo,
			about: m.about,
			// Also tidies what an older teammate's Odin sent before it did this itself.
			progress: m.progress && plainLine(m.progress),
		}));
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
			await deliver(
				m.paneId,
				"Odin: the user cancelled their yes to connecting with the teammate who may be working on the same thing. Nobody learns anything unless they say yes again.",
			);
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
	m.myYes = true;
	save(state);
	await deliver(
		m.paneId,
		"Odin: the user said yes to connecting with the teammate who may be working on the same thing. If they say yes too, Odin tells this session who it is. Until then nobody learns anything.",
	);
	await sendYes(id).catch(() => {});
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
	const mine = mySessions().find((s) => s.paneId === m.paneId);
	if (!team().peers[m.peer] || !mine) return;
	const mineHosts = !!(await hosted(m.paneId));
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
	const { talksWith } = await import("./index");
	const state = load();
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
			for (const found of Array.isArray(reply.matches) ? reply.matches : []) {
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
				state.matches[id] = {
					peer: key,
					paneId,
					theirSession: String(found.mine ?? "") || undefined,
					at: Date.now(),
					myYes: talking || undefined,
				};
				if (!talking) await deliver(paneId, askNote());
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
