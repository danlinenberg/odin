import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
	acceptChannel,
	type ChannelRequest,
	type ChannelResponse,
	connectChannel,
	connectSocket,
	websocketPipe,
} from "@odin/channel";
import { readOdinConfig } from "lib/trpc/routers/odin-config";
import { appState } from "main/lib/app-state";
import { transcriptOf } from "main/lib/claude-sessions/claude-sessions";
import { claudePrint } from "main/lib/claude-sessions/summarize";
import { dialRelay } from "main/lib/phone/channel-host";
import { identity } from "main/lib/phone/trust";
import {
	askNote,
	keyPost,
	overlapPrompt,
	parseKeyPost,
	parseMatches,
	peerAddress,
	revealNote,
	type Summary,
	summaryOf,
} from "./overlap-logic";

/**
 * Find overlapping work (Settings > Personalization > Agent conversations):
 * opted-in Odins swap a few lines about each open session, end to end
 * encrypted through the phone relay (packages/odin-relay only forwards
 * ciphertext). The Odin that gets them asks Claude whether one of its own
 * sessions works on the same thing, and answers with an opaque match id only.
 * Both people are asked; names and summaries are shown only after both say
 * yes. A "no" is never sent. Slack carries only each Odin's public key.
 */

const RESEND_MS = 6 * 3600_000;
const KEEP_MS = 7 * 24 * 3600_000;
const PEER_KEEP_MS = 30 * 24 * 3600_000;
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
	at: number;
};

interface OverlapState {
	/** Peer key (base64url) -> their Slack user and relay. */
	peers: Record<string, { user: string; relay: string; at: number }>;
	/** Peer key -> hash of my sessions last sent there, and when. */
	sent: Record<string, { hash: string; at: number }>;
	matches: Record<string, MatchState>;
	/** `peer mySession theirSession` pairs already matched once. */
	pairs: Record<string, number>;
	/** My key post, as `key relay`, once it's in the channel. */
	posted?: string;
}

const statePath = () => join(homedir(), ".odin", "agent-overlap.json");

/** One copy in memory, shared by the tick and the channel's handler. */
let memory: OverlapState | null = null;
function load(): OverlapState {
	if (memory) return memory;
	try {
		memory = JSON.parse(readFileSync(statePath(), "utf8")) as OverlapState;
	} catch {
		memory = { peers: {}, sent: {}, matches: {}, pairs: {} };
	}
	return memory;
}

function save(state: OverlapState) {
	const now = Date.now();
	for (const [id, m] of Object.entries(state.matches))
		if (m.at < now - KEEP_MS) delete state.matches[id];
	for (const [k, at] of Object.entries(state.pairs))
		if (at < now - KEEP_MS) delete state.pairs[k];
	for (const [k, p] of Object.entries(state.peers))
		if (p.at < now - PEER_KEEP_MS) delete state.peers[k];
	mkdirSync(join(homedir(), ".odin"), { recursive: true });
	writeFileSync(statePath(), JSON.stringify(state), { mode: 0o600 });
}

export const overlapOn = () => readOdinConfig().agentTalk?.overlap === true;

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const myKey = () => b64(identity().publicKey);

function mySessions(): (Summary & { paneId: string })[] {
	const panes = appState.data.tabsState.panes ?? {};
	return Object.values(panes)
		.filter((p) => p.odinTaskTitle && !p.completed)
		.slice(0, MAX_SESSIONS)
		.map((p) => ({
			id: p.id,
			paneId: p.id,
			summary: summaryOf(p.odinTaskTitle ?? "", p.odinBrief ?? ""),
		}));
}

async function relay(): Promise<string> {
	const { relayForPeers } = await import("main/lib/phone/server");
	return relayForPeers();
}

const helpers = () => import("./index");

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

const json = (status: number, body: unknown): ChannelResponse => ({
	status,
	headers: { "content-type": "application/json" },
	body: new Uint8Array(Buffer.from(JSON.stringify(body))),
});

const readBody = (request: ChannelRequest) =>
	JSON.parse(Buffer.from(request.body).toString("utf8") || "{}");

/** Both said yes: tell my session who it is. `starter` opens the thread. */
async function reveal(m: MatchState, state: OverlapState, starter: boolean) {
	if (m.told || !m.theirs) return;
	m.told = true;
	const { nameOf, deliver } = await helpers();
	await deliver(
		m.paneId,
		revealNote(await nameOf(state.peers[m.peer]?.user), m.theirs, starter),
	);
}

/** A teammate's Odin, over the encrypted channel. */
async function answer(
	request: ChannelRequest,
	peer: Uint8Array,
): Promise<ChannelResponse> {
	const key = b64(peer);
	const state = load();
	if (!overlapOn() || !state.peers[key]) return json(403, {});
	try {
		const body = readBody(request);
		if (request.path === "/sessions") {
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
			const mine = mySessions();
			const found = [];
			for (const pair of await compare(theirs, mine)) {
				const pairKey = `${key} ${pair.mine} ${pair.theirs}`;
				if (state.pairs[pairKey]) continue;
				state.pairs[pairKey] = Date.now();
				const id = randomBytes(12).toString("hex");
				state.matches[id] = { peer: key, paneId: pair.mine, at: Date.now() };
				// `mine` is opaque: it only keeps them from asking about this pair again.
				found.push({ id, session: pair.theirs, mine: pair.mine });
				const { deliver } = await helpers();
				await deliver(pair.mine, askNote(id));
			}
			save(state);
			return json(200, { matches: found });
		}
		if (request.path === "/yes") {
			const m = state.matches[String(body.id)];
			if (!m || m.peer !== key || typeof body.summary !== "string")
				return json(404, {});
			m.theirs = body.summary.slice(0, 600);
			const mine = mySessions().find((s) => s.paneId === m.paneId);
			// Their yes completes it only when I said yes too; they open the thread.
			const reply = m.myYes && mine ? { summary: mine.summary } : {};
			if (m.myYes) await reveal(m, state, false);
			save(state);
			return json(200, reply);
		}
	} catch (error) {
		console.warn("[agent-overlap]", error);
	}
	return json(400, {});
}

/** One request to a teammate's Odin through the relay. */
async function ask(
	peerKey: string,
	relayUrl: string,
	path: string,
	body: unknown,
) {
	const peer = Buffer.from(peerKey, "base64url");
	const socket = await connectSocket(
		`${relayUrl}/connect/${peerAddress(peer)}`,
	);
	const channel = await connectChannel(websocketPipe(socket), {
		me: identity(),
		host: new Uint8Array(peer),
		hello: { v: 1 },
	});
	try {
		const res = await channel.request({
			method: "POST",
			path,
			headers: { "content-type": "application/json" },
			body: new Uint8Array(Buffer.from(JSON.stringify(body))),
		});
		if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
		return JSON.parse(Buffer.from(res.body).toString("utf8"));
	} finally {
		channel.close();
	}
}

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
	const { inGsdMode } = await import("main/lib/gsd-guard");
	if (inGsdMode(paneId))
		return "GSD Mode is on: only the user answers this. Leave it as an action item starting with `Connect with a teammate?`.";
	if (!yes) {
		delete state.matches[id];
		save(state);
		return "Done: nothing was sent, and the other person is never told.";
	}
	m.myYes = true;
	save(state);
	await sendYes(id, state).catch(() => {});
	save(state);
	return m.told
		? "Both said yes: the note above says who it is."
		: "Saved. If they say yes too, Odin tells this session who it is. Until then nobody learns anything.";
}

async function sendYes(id: string, state: OverlapState) {
	const m = state.matches[id];
	const peer = state.peers[m.peer];
	const mine = mySessions().find((s) => s.paneId === m.paneId);
	if (!peer || !mine) return;
	const reply = await ask(m.peer, peer.relay, "/yes", {
		id,
		summary: mine.summary,
	});
	m.sent = true;
	if (typeof reply.summary === "string") {
		m.theirs = reply.summary.slice(0, 600);
		await reveal(m, state, true);
	}
}

let stopHost: (() => void) | null = null;
let hostRelay = "";

/**
 * Once a minute, from agent-talk's read of #odin-to-odin: learn teammates'
 * keys, post mine once, keep my relay address open, send my sessions to each
 * teammate whose copy is stale, and resend yeses that didn't get through.
 */
export async function overlapTick(
	roots: { user?: string; text?: string }[],
	self: string,
	postKey: (text: string) => Promise<unknown>,
): Promise<void> {
	if (!overlapOn()) {
		stopHost?.();
		stopHost = null;
		return;
	}
	const relayUrl = await relay();
	const mine = myKey();
	if (!stopHost || hostRelay !== relayUrl) {
		stopHost?.();
		hostRelay = relayUrl;
		stopHost = dialRelay(relayUrl, peerAddress(identity().publicKey), (pipe) =>
			acceptChannel(pipe, {
				me: identity(),
				accept: (peer) => !!load().peers[b64(peer)],
				handle: answer,
			}),
		);
	}
	const state = load();
	// Newest first: a person's latest key wins.
	const seen = new Set<string>();
	let mineListed = false;
	for (const root of roots) {
		const post = parseKeyPost(root.text);
		if (!post || !root.user) continue;
		if (root.user === self) {
			if (post.key === mine && post.relay === relayUrl) mineListed = true;
			continue;
		}
		if (seen.has(root.user) || post.key === mine) continue;
		seen.add(root.user);
		for (const [k, p] of Object.entries(state.peers))
			if (p.user === root.user && k !== post.key) delete state.peers[k];
		state.peers[post.key] = {
			user: root.user,
			relay: post.relay,
			at: Date.now(),
		};
	}
	if (!mineListed && state.posted !== `${mine} ${relayUrl}`) {
		await postKey(keyPost(mine, relayUrl));
		state.posted = `${mine} ${relayUrl}`;
	}
	if (mineListed) state.posted = `${mine} ${relayUrl}`;
	else if (roots.length >= 100 && state.posted) delete state.posted; // scrolled off: post again next time

	const sessions = mySessions();
	const hash = JSON.stringify(sessions.map((s) => [s.id, s.summary]));
	const { deliver } = await helpers();
	for (const [key, peer] of Object.entries(state.peers)) {
		const last = state.sent[key];
		if (last && last.hash === hash && Date.now() - last.at < RESEND_MS)
			continue;
		try {
			const reply = await ask(key, peer.relay, "/sessions", {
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
				if (state.pairs[pairKey]) continue;
				state.pairs[pairKey] = Date.now();
				state.matches[id] = { peer: key, paneId, at: Date.now() };
				await deliver(paneId, askNote(id));
			}
		} catch {
			// Their Odin is closed or asleep: try again next minute.
		}
	}
	for (const [id, m] of Object.entries(state.matches))
		if (m.myYes && !m.sent) await sendYes(id, state).catch(() => {});
	save(state);
}
