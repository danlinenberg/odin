import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	acceptChannel,
	type ChannelRequest,
	type ChannelResponse,
	connectChannel,
	connectSocket,
	websocketPipe,
} from "@odin/channel";
import { hostReplyScript } from "main/lib/remote-host/session";
import {
	addressesOf,
	cleanName,
	hostTalkCommand,
	ownerOf,
	type StoredConversation,
	sendTurns,
	talkNote,
	talkTask,
	turnRefusal,
} from "../../agent-talk/logic";
import { displayName, peerAddress } from "../../agent-talk/overlap-logic";
import { dialRelay } from "../channel-host";
import type { Trust } from "../trust";
import { addTask } from "./inbox";
import { shell, startHere } from "./router";
import { findSession, hostPaths, readAway } from "./sessions";

/**
 * Agent to agent with this user's computer closed: the phone server on the
 * remote host answers their teammates for them, with the host's own key
 * (their teammates know it from the user's team link and hellos). The
 * user's Odin writes their team and conversations here at each sync
 * (remote-host/phone-host-sync) and takes back what came in meanwhile.
 *
 * A teammate's turn goes into the host session that already has the
 * conversation, or, with Tasks with the Mac closed on, starts one from the
 * session template the user's Odin left here. That session replies with
 * `phone-host.js talk` (hostTalkCommand), which sends from here. Without
 * either, the turn waits for the user's computer.
 */

type Peer = { name: string; relay: string; hostKeys?: string[] };
type Team = { name?: string; relay?: string; peers?: Record<string, Peer> };
type Conversation = StoredConversation & {
	paneId?: string;
	members?: string[];
};

const ID = /^[0-9a-f]{24}$/;

/** The host's own key (server.ts), set before anything here runs. */
let trust: Trust | null = null;
export const setHostTrust = (t: Trust) => {
	trust = t;
};
const me = () => {
	if (!trust) throw new Error("No host key");
	return trust.identity();
};

const files = () => ({
	team: join(hostPaths.dir, "agent-team.json"),
	talk: join(hostPaths.dir, "agent-talk.json"),
});

function readJson<T>(path: string, empty: T): T {
	try {
		const value = JSON.parse(readFileSync(path, "utf8"));
		return value && typeof value === "object" ? value : empty;
	} catch {
		return empty;
	}
}

/** No team file: the user's Agent to agent is off, and nobody gets in. */
export const readTeam = () => readJson<Team>(files().team, {});
const peersOf = (team: Team) => team.peers ?? {};

/**
 * Each change re-reads the file and writes it whole, so the server and a
 * session's `talk` don't keep stale copies of each other's turns.
 * shortcut: two writers at the same instant can lose one turn; upgrade to a lock if that shows up.
 */
function update<T>(work: (all: Record<string, Conversation>) => T): T {
	const all = readJson<Record<string, Conversation>>(files().talk, {});
	const out = work(all);
	const path = files().talk;
	writeFileSync(`${path}.new`, JSON.stringify(all), { mode: 0o600 });
	renameSync(`${path}.new`, path);
	return out;
}

const everyone = (c: Conversation) => [c.peer, ...(c.members ?? [])];
const nameOf = (team: Team, key: string) =>
	displayName(peersOf(team)[key]?.name ?? "") || "Someone";

/** Types a teammate's turn into its session here, or starts one; false when neither can be done now. */
async function deliverHere(
	id: string,
	c: Conversation,
	who: string,
	text: string,
): Promise<boolean> {
	const target = c.hostSession ?? c.paneId;
	const session = target ? await findSession(target) : null;
	if (session) {
		const note = talkNote(id, who, text, hostTalkCommand(id));
		return (await shell.run(hostReplyScript(session.sessionId, note))) === 0;
	}
	if (!readAway()) return false;
	const task = addTask(talkTask(id, who, text, hostTalkCommand(id)));
	const started = await startHere(task.key).catch(() => null);
	if (!started) return false;
	c.hostSession = started.paneId;
	return true;
}

/** A teammate's turn, from their computer or one of their hosts (`owner` is them). */
async function onTalk(
	owner: string,
	body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
	const id = String(body.conversation ?? "");
	const text = typeof body.text === "string" ? body.text.slice(0, 8000) : "";
	if (!ID.test(id) || !text.trim()) throw new Error("bad turn");
	const relayed = typeof body.from === "string" ? cleanName(body.from) : "";
	const turn = update((all) => {
		let c = all[id];
		if (c && !everyone(c).includes(owner)) throw new Error("not theirs");
		if (c?.paused) return null;
		c ??= all[id] = { peer: owner, messages: [], at: 0 };
		const t = {
			mine: false,
			text,
			at: Date.now(),
			unseen: true,
			from: relayed || undefined,
		};
		c.messages.push(t);
		c.at = t.at;
		return t;
	});
	if (!turn) return { paused: true };
	// Their Odin waits on this answer: the session gets the turn after.
	void deliverWaiting(id).catch(() => {});
	return {};
}

function onPause(owner: string, body: Record<string, unknown>) {
	const id = String(body.conversation ?? "");
	update((all) => {
		const c = all[id];
		if (!c || !everyone(c).includes(owner))
			throw new Error("no such conversation");
		c.paused = body.paused === true;
	});
	return {};
}

const json = (status: number, body: unknown): ChannelResponse => ({
	status,
	headers: { "content-type": "application/json" },
	body: new Uint8Array(Buffer.from(JSON.stringify(body))),
});

/** A teammate's Odin (or their host) calling: only the user's teammates get in. */
export async function answerTeammate(
	request: ChannelRequest,
	peer: Uint8Array,
): Promise<ChannelResponse> {
	const owner = ownerOf(
		peersOf(readTeam()),
		Buffer.from(peer).toString("base64url"),
	);
	if (!owner) return json(403, {});
	let body: Record<string, unknown>;
	try {
		body = JSON.parse(Buffer.from(request.body).toString("utf8") || "{}");
	} catch {
		return json(400, {});
	}
	try {
		if (request.path === "/talk") return json(200, await onTalk(owner, body));
		if (request.path === "/pause") return json(200, onPause(owner, body));
		return json(404, {});
	} catch (error) {
		console.warn("[phone-host] talk", request.path, error);
		return json(400, {});
	}
}

/** One request to a teammate: their computer, else a host of theirs. */
async function ask(
	key: string,
	path: string,
	body: unknown,
): Promise<Record<string, unknown>> {
	const peer = peersOf(readTeam())[key];
	if (!peer) throw new Error("Not a teammate");
	let failed: unknown;
	for (const address of addressesOf(key, peer)) {
		try {
			const publicKey = new Uint8Array(Buffer.from(address, "base64url"));
			const socket = await connectSocket(
				`${peer.relay}/connect/${peerAddress(publicKey)}`,
			);
			const channel = await connectChannel(websocketPipe(socket), {
				me: me(),
				host: publicKey,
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
		} catch (error) {
			failed = error;
		}
	}
	throw failed;
}

/** Sends a conversation's waiting turns, oldest first, as the user's computer does. */
async function flush(id: string): Promise<void> {
	const c = readJson<Record<string, Conversation>>(files().talk, {})[id];
	if (!c || c.paused) return;
	const sent = new Map<string, { to?: string[]; pending?: boolean }>();
	const { paused } = await sendTurns(c.messages, c.peer, async (key, turn) => {
		const answer = await ask(key, "/talk", {
			conversation: id,
			text: turn.text,
		});
		return answer.paused === true;
	});
	for (const t of c.messages)
		if (t.mine) sent.set(`${t.at}|${t.text}`, { to: t.to, pending: t.pending });
	update((all) => {
		const saved = all[id];
		if (!saved) return;
		for (const t of saved.messages) {
			const done = t.mine ? sent.get(`${t.at}|${t.text}`) : undefined;
			if (done) Object.assign(t, done);
		}
		if (paused) {
			saved.paused = true;
			saved.messages = saved.messages.filter((t) => !(t.mine && t.pending));
		}
	});
}

/**
 * `phone-host.js talk <conversation> <text>`: a session here replies with
 * the user's computer closed. Prints what the session reads back.
 */
export async function talkFromSession(
	id: string,
	text: string,
): Promise<string> {
	if (!ID.test(id)) return "No such conversation.";
	const why = update((all) => {
		const c = all[id];
		if (!c) return "No such conversation.";
		const refusal = turnRefusal(c, text);
		if (refusal) return refusal;
		const at = Date.now();
		c.messages.push({
			mine: true,
			text: text.trim(),
			at,
			pending: true,
			to: everyone(c),
		});
		c.at = at;
		return null;
	});
	if (why) return why;
	await flush(id).catch(() => {});
	const c = readJson<Record<string, Conversation>>(files().talk, {})[id];
	const team = readTeam();
	const names = (c ? everyone(c) : []).map((k) => nameOf(team, k)).join(", ");
	if (c?.paused) return "Not sent: someone in it paused this conversation.";
	return c?.messages.some((t) => t.mine && t.pending)
		? `Not every Odin in it is open right now: the turn waits and goes to ${names}'s agent once each one is (conversation ${id}). Their replies are typed into this session.`
		: `Sent to ${names}'s agent (conversation ${id}). Their replies are typed into this session.`;
}

/** Their turns not typed into a session yet, oldest first; stops at the first that can't go now. */
async function deliverWaiting(id: string): Promise<void> {
	const c = readJson<Record<string, Conversation>>(files().talk, {})[id];
	if (!c) return;
	const team = readTeam();
	for (const turn of c.messages) {
		if (turn.mine || !turn.unseen) continue;
		const who = turn.from ?? nameOf(team, c.peer);
		if (!(await deliverHere(id, c, who, turn.text).catch(() => false))) return;
		update((all) => {
			const saved = all[id];
			if (!saved) return;
			saved.hostSession ??= c.hostSession;
			for (const t of saved.messages)
				if (!t.mine && t.at === turn.at && t.text === turn.text)
					t.unseen = false;
		});
	}
}

/** Turns still waiting to go or to be typed in, tried again every minute. */
async function tick(): Promise<void> {
	const all = readJson<Record<string, Conversation>>(files().talk, {});
	for (const [id, c] of Object.entries(all)) {
		if (!c.paused && c.messages.some((t) => t.mine && t.pending))
			await flush(id).catch(() => {});
		if (c.messages.some((t) => !t.mine && t.unseen))
			await deliverWaiting(id).catch(() => {});
	}
}

/**
 * Listens for the user's teammates at the host key's Agent to agent address
 * on the relay, and retries what waits. Returns the stop.
 */
export function startTalkServer(relay: string, hostKeys: Trust): () => void {
	setHostTrust(hostKeys);
	const stopRelay = dialRelay(
		readTeam().relay || relay,
		peerAddress(me().publicKey),
		(pipe) =>
			acceptChannel(pipe, {
				me: me(),
				accept: () => true,
				handle: answerTeammate,
			}),
	);
	const timer = setInterval(() => void tick().catch(() => {}), 60_000);
	return () => {
		clearInterval(timer);
		stopRelay();
	};
}
