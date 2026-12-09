import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readOdinConfig } from "lib/trpc/routers/odin-config";
import { ODIN_HOME_DIR } from "main/lib/app-environment";
import { appState } from "main/lib/app-state";
import { transcriptOf } from "main/lib/claude-sessions/claude-sessions";
import { claudePrint } from "main/lib/claude-sessions/summarize";
import {
	askNote,
	overlapPrompt,
	parseMatches,
	recentSessions,
	revealNote,
	type Summary,
	summaryOf,
} from "./overlap-logic";
import { ask, handle, peerName, team } from "./peers";

/**
 * Find teammates working on the same thing (Settings > Advanced > Agent to
 * agent): Odins on one team swap a few lines about each open session over
 * the encrypted line (./peers.ts). The Odin that gets them asks Claude
 * whether one of its own sessions works on the same thing, and answers with
 * an opaque match id only. Both people are asked; names and summaries are
 * shown only after both say yes. A "no" is never sent.
 */

const RESEND_MS = 6 * 3600_000;
const KEEP_MS = 7 * 24 * 3600_000;
const MAX_SESSIONS = 20;

type MatchState = {
	peer: string;
	paneId: string;
	/** Filled once they said yes: their summary. */
	theirs?: string;
	myYes?: boolean;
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
	for (const [id, m] of Object.entries(state.matches))
		if (m.at < now - KEEP_MS) delete state.matches[id];
	for (const [k, at] of Object.entries(state.pairs))
		if (at < now - KEEP_MS) delete state.pairs[k];
	mkdirSync(ODIN_HOME_DIR, { recursive: true });
	writeFileSync(statePath(), JSON.stringify(state), { mode: 0o600 });
}

export const overlapOn = () =>
	readOdinConfig().agentTalk?.on === true &&
	readOdinConfig().agentTalk?.overlap === true;

function mySessions(): (Summary & { paneId: string })[] {
	const panes = appState.data.tabsState.panes ?? {};
	return recentSessions(
		Object.values(panes).filter((p) => p.odinTaskTitle && !p.completed),
		MAX_SESSIONS,
	).map((p) => ({
		id: p.id,
		paneId: p.id,
		summary: summaryOf(p.odinTaskTitle ?? "", p.odinBrief ?? ""),
	}));
}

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

/** Both said yes: tell my session who it is. `starter` opens the conversation. */
async function reveal(m: MatchState, starter: boolean) {
	if (m.told || !m.theirs) return;
	m.told = true;
	await deliver(m.paneId, revealNote(peerName(m.peer), m.theirs, starter));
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
 * Undefined puts it on my task list instead.
 */
export async function paneForTurn(
	name: string,
	text: string,
): Promise<string | undefined> {
	const [hit] = await compare(
		[{ id: "turn", summary: text.slice(0, 600) }],
		mySessions(),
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
		if (state.pairs[pairKey] || talksWith(pair.mine, key)) continue;
		state.pairs[pairKey] = Date.now();
		const id = randomBytes(12).toString("hex");
		state.matches[id] = { peer: key, paneId: pair.mine, at: Date.now() };
		// `mine` is opaque: it only keeps them from asking about this pair again.
		found.push({ id, session: pair.theirs, mine: pair.mine });
		await deliver(pair.mine, askNote(id));
	}
	save(state);
	return { matches: found };
});

handle("/yes", async (key, body) => {
	const state = load();
	const m = state.matches[String(body.id)];
	if (!m || m.peer !== key || typeof body.summary !== "string")
		throw new Error("no such match");
	m.theirs = body.summary.slice(0, 600);
	const mine = mySessions().find((s) => s.paneId === m.paneId);
	// Their yes completes it only when I said yes too; they start the conversation.
	const reply = m.myYes && mine ? { summary: mine.summary } : {};
	if (m.myYes) await reveal(m, false);
	save(state);
	return reply;
});

/** A session's answer to askNote (action=overlap). */
export async function overlapAnswer(
	args: Record<string, unknown>,
): Promise<string> {
	const id = String(args.match ?? "");
	const paneId = String(args.paneId ?? "");
	const yes = String(args.answer ?? "") === "yes";
	const state = load();
	const m = state.matches[id];
	if (!m || m.paneId !== paneId) return "No such match for this session.";
	// Only the user decides, so Odin asks them in its window whatever the session says.
	const { GSD_ASK_MS } = await import("main/lib/gsd-guard");
	const { askRenderer } = await import("main/lib/notifications/server");
	const answer = await askRenderer(
		"gsd-approve",
		{
			paneId,
			question: yes
				? "may be working on the same thing as someone on your team. Connect with them?"
				: "wants to turn down a teammate who may be working on the same thing. Allow it?",
			what: yes
				? "Odin doesn't know who yet: names and what each of you works on are shown once you both say yes."
				: "Nothing is sent: they are never told.",
		},
		GSD_ASK_MS,
	).catch(() => "");
	if (answer !== "allow")
		return "Not answered: the user didn't allow it in Odin's window. Leave it as an action item starting with `Connect with a teammate?`.";
	if (!yes) {
		delete state.matches[id];
		save(state);
		return "Done: nothing was sent, and the other person is never told.";
	}
	m.myYes = true;
	save(state);
	await sendYes(id).catch(() => {});
	save(state);
	return m.told
		? "Both said yes: the note above says who it is."
		: "Saved. If they say yes too, Odin tells this session who it is. Until then nobody learns anything.";
}

async function sendYes(id: string) {
	const m = load().matches[id];
	const mine = mySessions().find((s) => s.paneId === m.paneId);
	if (!team().peers[m.peer] || !mine) return;
	const reply = await ask(m.peer, "/yes", { id, summary: mine.summary });
	m.sent = true;
	if (typeof reply.summary === "string") {
		m.theirs = reply.summary.slice(0, 600);
		await reveal(m, true);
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
				if (state.pairs[pairKey] || talksWith(paneId, key)) continue;
				state.pairs[pairKey] = Date.now();
				state.matches[id] = { peer: key, paneId, at: Date.now() };
				await deliver(paneId, askNote(id));
			}
		} catch {
			// Their Odin is closed, asleep or has this off: try again next minute.
		}
	}
	for (const [id, m] of Object.entries(state.matches))
		if (m.myYes && !m.sent) await sendYes(id).catch(() => {});
	save(state);
}
