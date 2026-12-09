import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ODIN_HOME_DIR } from "main/lib/app-environment";
import {
	contactNote,
	pickPerson,
	talkNote,
	talkTask,
	teammateFor,
	turnRefusal,
} from "./logic";
import { ask, handle, keepLine, peerName, talkOn, team } from "./peers";

/**
 * Agent to agent (Settings > Advanced > Agent to agent): a session talks with
 * a teammate's Odin session, turn by turn, over the encrypted line in
 * ./peers.ts. Every turn is kept here, so both people watch and pause the
 * conversation in the session's drawer. A turn to a teammate whose Odin is
 * closed waits and goes once it answers.
 */

const EVERY_MS = 60_000;
/** A conversation nobody wrote in for a week is forgotten. */
const KEEP_MS = 7 * 24 * 3600_000;
const ID = /^[0-9a-f]{24}$/;

export type Turn = {
	mine: boolean;
	text: string;
	at: number;
	pending?: boolean;
	/** Their turn, not yet typed into a session or put on my list. */
	unseen?: boolean;
};
export type Conversation = {
	peer: string;
	/** Their name when it started: still shown after they leave the team. */
	name?: string;
	paneId?: string;
	messages: Turn[];
	paused?: boolean;
	/** Its first turn is on my task list, waiting for a session to answer it. */
	tasked?: boolean;
	/** Odin already looked for a session of mine on the same thing. */
	routed?: boolean;
	at: number;
};

const statePath = () => join(ODIN_HOME_DIR, "agent-talk.json");

/** Sessions told their task came from a teammate, and since when Odin tells them. */
type Contacts = { since: number; told: Record<string, number> };

let memory: Record<string, Conversation> | null = null;
let contacts: Contacts | null = null;
function conversations(): Record<string, Conversation> {
	if (memory) return memory;
	try {
		const file = JSON.parse(readFileSync(statePath(), "utf8"));
		memory = file.conversations ?? {};
		contacts = file.contacts ?? null;
	} catch {
		memory = {};
	}
	return memory as Record<string, Conversation>;
}

function contactsState(): Contacts {
	conversations();
	contacts ??= { since: Date.now(), told: {} };
	return contacts;
}

function save() {
	const all = conversations();
	for (const [id, c] of Object.entries(all))
		if (c.at < Date.now() - KEEP_MS) delete all[id];
	if (contacts)
		for (const [pane, at] of Object.entries(contacts.told))
			if (at < Date.now() - KEEP_MS) delete contacts.told[pane];
	mkdirSync(ODIN_HOME_DIR, { recursive: true });
	writeFileSync(statePath(), JSON.stringify({ conversations: all, contacts }), {
		mode: 0o600,
	});
}

export async function deliver(paneId: string, text: string) {
	const { deliverToSession } = await import("main/lib/phone/router");
	await deliverToSession(paneId, text);
}

/** True once the window took the task: it doesn't while Settings is open. */
async function addTask(text: string): Promise<boolean> {
	const { askRenderer } = await import("main/lib/notifications/server");
	return typeof (await askRenderer("add", { text })) === "string";
}

/** One send or delivery at a time per conversation, so the tick and a turn never send the same thing twice. */
const busy = new Map<string, Promise<unknown>>();
function inTurn(id: string, work: () => Promise<void>): Promise<void> {
	const next = (busy.get(id) ?? Promise.resolve()).then(work, work);
	busy.set(
		id,
		next.catch(() => {}),
	);
	return next;
}

/** Sends a conversation's waiting turns, oldest first; stops at the first that can't go. */
const flush = (id: string) =>
	inTurn(id, async () => {
		const c = conversations()[id];
		for (const turn of c?.messages ?? []) {
			if (!turn.pending) continue;
			const reply = await ask(c.peer, "/talk", {
				conversation: id,
				text: turn.text,
			});
			turn.pending = false;
			if (reply.paused) {
				c.paused = true;
				c.messages = c.messages.filter((t) => t !== turn);
				break;
			}
		}
		save();
	});

/**
 * Their turns into the conversation's session, or its first turn onto my
 * list until a session answers; what can't land now is kept for the next try.
 */
const deliverUnseen = (id: string) =>
	inTurn(id, async () => {
		const c = conversations()[id];
		if (!c) return;
		const name = peerName(c.peer);
		if (!c.paneId && !c.tasked && !c.routed) {
			const first = c.messages.find((t) => !t.mine)?.text ?? "";
			const { paneForTurn } = await import("./overlap");
			c.paneId = await paneForTurn(name, first).catch(() => undefined);
			c.routed = true;
			save();
		}
		for (const turn of c.messages) {
			if (!turn.unseen) continue;
			if (c.paneId) await deliver(c.paneId, talkNote(id, name, turn.text));
			else if (c.tasked) break;
			else if (await addTask(talkTask(id, name, turn.text))) c.tasked = true;
			else break;
			turn.unseen = false;
			save();
		}
	});

handle("/talk", async (key, body) => {
	const id = String(body.conversation ?? "");
	const text = typeof body.text === "string" ? body.text.slice(0, 8000) : "";
	if (!ID.test(id) || !text.trim()) throw new Error("bad turn");
	const all = conversations();
	let c = all[id];
	if (c && c.peer !== key) throw new Error("not theirs");
	if (c?.paused) return { paused: true };
	if (!c) {
		const { matchedPane } = await import("./overlap");
		c = all[id] = {
			peer: key,
			name: peerName(key),
			paneId: matchedPane(key),
			messages: [],
			at: 0,
		};
	}
	c.messages.push({ mine: false, text, at: Date.now(), unseen: true });
	c.at = Date.now();
	save();
	// Their Odin waits on this answer: the session or task gets the turn after.
	void deliverUnseen(id).catch((error) =>
		console.warn("[agent-talk] deliver", error?.message ?? error),
	);
	return {};
});

handle("/pause", async (key, body) => {
	const c = conversations()[String(body.conversation ?? "")];
	if (!c || c.peer !== key) throw new Error("no such conversation");
	c.paused = body.paused === true;
	save();
	return {};
});

/**
 * A session's turn (action=talk): to `conversation`, or a new one with the
 * teammate `invite` names. The answer is what the session reads back.
 */
export async function talk(args: Record<string, unknown>): Promise<string> {
	const paneId = String(args.paneId ?? "");
	const invite = String(args.invite ?? "").trim();
	const text = String(args.text ?? "").trim();
	if (!talkOn())
		return "Agent to agent is off. The user turns it on in Settings > Advanced > Agent to agent.";
	if (!paneId) return "Need paneId: pass $ODIN_PANE_ID.";
	const all = conversations();
	let id = String(args.conversation ?? "");
	let c = all[id];
	if (id) {
		if (!c) return "No such conversation.";
		// A conversation started from a task belongs to the first session that answers.
		c.paneId ??= paneId;
		if (c.paneId !== paneId)
			return "That conversation belongs to another session.";
		// Turns that came in after the task are this session's now.
		void deliverUnseen(id).catch(() => {});
	} else {
		const peers = Object.entries(team().peers).map(([key, p]) => ({
			id: key,
			names: [p.name],
		}));
		const who = pickPerson(peers, invite);
		if ("error" in who) return who.error;
		id = randomBytes(12).toString("hex");
		c = {
			peer: who.id,
			name: peerName(who.id),
			paneId,
			messages: [],
			at: Date.now(),
		};
	}
	const why = turnRefusal(c, text);
	if (why) return why;
	// Autopilot: nobody is watching, so the adversarial reviewer decides
	// whether the turn goes out. No verdict is no turn.
	const { inGsdMode } = await import("main/lib/gsd-guard");
	if (inGsdMode(paneId)) {
		const { judgeGsdTalk } = await import("main/lib/gsd-judge");
		const name = peerName(c.peer);
		const held = await judgeGsdTalk(
			text,
			c.messages.map((t) => ({
				who: t.mine ? "this session" : `${name}'s agent`,
				text: t.text,
			})),
		).catch(() => "the reviewer could not check it");
		if (held)
			return `Not sent - Autopilot's reviewer held it: ${held}. Don't send it another way. Leave it as an action item for the user and go on.`;
	}
	all[id] = c;
	c.messages.push({ mine: true, text, at: Date.now(), pending: true });
	c.at = Date.now();
	save();
	const sent = await flush(id).then(
		() => !c.messages.some((t) => t.pending),
		() => false,
	);
	if (c.paused) return "Not sent: the other person paused this conversation.";
	return sent
		? `Sent to ${peerName(c.peer)}'s agent (conversation ${id}). Odin types their reply into this session when it comes.`
		: `${peerName(c.peer)}'s Odin isn't open right now: the turn waits and goes once it is (conversation ${id}). Odin types their reply into this session when it comes.`;
}

/** This session already talks with that teammate: no overlap ask for them. */
export const talksWith = (paneId: string, peer: string) =>
	Object.values(conversations()).some(
		(c) => c.paneId === paneId && c.peer === peer,
	);

/** The drawer's Agent to agent view: this session's conversations. */
export function conversationsOf(paneId: string) {
	return Object.entries(conversations())
		.filter(([, c]) => c.paneId === paneId)
		.map(([id, c]) => ({
			id,
			name: team().peers[c.peer]?.name ?? c.name ?? peerName(c.peer),
			paused: !!c.paused,
			messages: c.messages,
		}));
}

/** The drawer's Pause: both sides stop; the other Odin learns once it is open. */
export async function setPaused(id: string, paused: boolean) {
	const c = conversations()[id];
	if (!c) return;
	c.paused = paused;
	save();
	await ask(c.peer, "/pause", { conversation: id, paused }).catch(() => {});
}

async function tick(): Promise<void> {
	await keepLine();
	if (!talkOn()) return;
	for (const [id, c] of Object.entries(conversations())) {
		if (!c.paused && c.messages.some((t) => t.pending))
			await flush(id).catch(() => {});
		if (c.messages.some((t) => t.unseen))
			await deliverUnseen(id).catch(() => {});
	}
	await tellContacts();
	const { overlapTick } = await import("./overlap");
	await overlapTick();
}

/**
 * A session whose task came from a teammate's message learns it can ask
 * their agent. Once per session, and only sessions started since this was
 * first on, so turning it on doesn't type into every open one.
 */
async function tellContacts(): Promise<void> {
	const { appState } = await import("main/lib/app-state");
	const state = contactsState();
	const people = Object.entries(team().peers).map(([id, p]) => ({
		id,
		names: [p.name],
	}));
	if (!people.length) return;
	for (const pane of Object.values(appState.data.tabsState.panes ?? {})) {
		if (!pane.odinContact || !pane.odinTaskTitle || pane.completed) continue;
		if (state.told[pane.id]) continue;
		if ((Number(pane.id.split("-")[1]) || 0) < state.since) continue;
		const key = teammateFor(people, pane.odinContact);
		if (!key) continue;
		state.told[pane.id] = Date.now();
		save();
		await deliver(pane.id, contactNote(peerName(key))).catch(() => {});
	}
	save();
}

let running = false;
export function startAgentTalk(): void {
	const run = () => {
		if (running) return;
		running = true;
		tick()
			.catch((error) => console.warn("[agent-talk]", error?.message ?? error))
			.finally(() => {
				running = false;
			});
	};
	run();
	setInterval(run, EVERY_MS).unref();
}
