import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ODIN_HOME_DIR } from "main/lib/app-environment";
import {
	cleanName,
	connectNote,
	contactNote,
	conversationWith,
	deliveredNote,
	landedNote,
	localRefusal,
	pickPerson,
	sendTurns,
	talkNote,
	talkTask,
	teammateFor,
	turnLimit,
	turnRefusal,
} from "./logic";
import { displayName } from "./overlap-logic";
import {
	ask,
	handle,
	keepLine,
	myName,
	peerName,
	talkOn,
	talkSession,
	team,
} from "./peers";

/**
 * Agent to agent (Settings > Remote > Agent to agent): a session talks with
 * a teammate's Odin session, turn by turn, over the encrypted line in
 * ./peers.ts. Every turn is kept here, so both people watch and pause the
 * conversation in the session's drawer. A turn to a teammate whose Odin is
 * closed waits and goes once it answers.
 *
 * A group: the session that started a conversation can add more teammates
 * (action=talk with conversation and invite). Its Odin relays every turn to
 * everyone else, so the others need not be teammates of each other.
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
	/** Teammates (keys) this turn still has to reach; none set means the one peer. */
	to?: string[];
	/** Who wrote it, when it isn't the one peer: a group member, or relayed by the group's Odin. */
	from?: string;
	/** Their turn, not yet typed into a session or put on my list. */
	unseen?: boolean;
	/** Mine: the session was told it waits, so it hears when a retry delivers it. */
	waiting?: boolean;
};
export type Conversation = {
	peer: string;
	/** More teammates in it: I started it, so my Odin relays every turn between them. */
	members?: string[];
	/** Their name when it started: still shown after they leave the team. */
	name?: string;
	paneId?: string;
	messages: Turn[];
	paused?: boolean;
	/** Its first turn is on my task list, waiting for a session to answer it. */
	tasked?: boolean;
	/** Odin already looked for a session of mine on the same thing. */
	routed?: boolean;
	/** Their Odin's last answer: my turn went into a session of theirs. */
	inSession?: boolean;
	/** A user asked for it (Talk with a teammate's agent): it may reach a session on this computer, once let in. */
	manual?: boolean;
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

/** Everyone in a conversation besides me. */
const everyone = (c: Conversation) => [c.peer, ...(c.members ?? [])];

const names = (keys: string[]) => keys.map((key) => peerName(key)).join(", ");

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

/**
 * Sends a conversation's waiting turns, oldest first. A teammate whose Odin
 * doesn't answer gets nothing newer until the older turn reaches them.
 */
const flush = (id: string) =>
	inTurn(id, async () => {
		const c = conversations()[id];
		if (!c) return;
		let inSession = true;
		const { paused } = await sendTurns(
			c.messages,
			c.peer,
			async (key, turn) => {
				const answer = await ask(key, "/talk", {
					conversation: id,
					text: turn.text,
					from: turn.mine ? undefined : turn.from,
					manual: c.manual,
				});
				// Older Odins don't say: count it as in a session, as before.
				if (answer.inSession === false) inSession = false;
				return answer.paused === true;
			},
		);
		c.inSession = inSession;
		for (const turn of c.messages) {
			if (!turn.waiting || turn.pending) continue;
			turn.waiting = false;
			if (c.paneId)
				await deliver(
					c.paneId,
					deliveredNote(id, peerName(c.peer), inSession),
				).catch(() => {});
		}
		if (paused) {
			c.paused = true;
			// My turn that hit the pause never went: it isn't part of the conversation.
			c.messages = c.messages.filter((t) => !(t.mine && t.pending));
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
			c.paneId = await paneForTurn(name, first, c.manual === true).catch(
				() => undefined,
			);
			c.routed = true;
			save();
		}
		for (const turn of c.messages) {
			if (!turn.unseen) continue;
			const who = turn.from ?? name;
			if (c.paneId) await deliver(c.paneId, talkNote(id, who, turn.text));
			else if (c.tasked) break;
			else if (await addTask(talkTask(id, who, turn.text))) c.tasked = true;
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
	if (c && !everyone(c).includes(key)) throw new Error("not theirs");
	if (c?.paused) return { paused: true };
	if (!c) {
		const { matchedPane } = await import("./overlap");
		c = all[id] = {
			peer: key,
			name: peerName(key),
			paneId: matchedPane(key),
			messages: [],
			at: 0,
			manual: body.manual === true || undefined,
		};
	}
	// A group I started: the turn goes on to everyone else in it.
	const others = everyone(c).filter((k) => k !== key);
	const relayed = typeof body.from === "string" ? cleanName(body.from) : "";
	const group = (c.members?.length ?? 0) > 0;
	c.messages.push({
		mine: false,
		text,
		at: Date.now(),
		unseen: true,
		from: group ? peerName(key) : relayed || undefined,
		...(group ? { to: others, pending: true } : {}),
	});
	c.at = Date.now();
	save();
	// Their Odin waits on this answer: the session or task gets the turn after.
	void deliverUnseen(id).catch((error) =>
		console.warn("[agent-talk] deliver", error?.message ?? error),
	);
	if (group)
		void flush(id).catch((error) =>
			console.warn("[agent-talk] relay", error?.message ?? error),
		);
	// Their Odin tells its session whether my agent has the turn yet.
	return { inSession: !!c.paneId };
});

handle("/pause", async (key, body) => {
	const id = String(body.conversation ?? "");
	const c = conversations()[id];
	if (!c || !everyone(c).includes(key)) throw new Error("no such conversation");
	c.paused = body.paused === true;
	save();
	// In a group I started, a pause stops everyone in it.
	for (const other of everyone(c).filter((k) => k !== key))
		void ask(other, "/pause", { conversation: id, paused: c.paused }).catch(
			() => {},
		);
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
		return "Agent to agent is off. The user turns it on in Settings > Remote > Agent to agent.";
	if (!paneId) return "Need paneId: pass $ODIN_PANE_ID.";
	const { appState } = await import("main/lib/app-state");
	const manual = askedToTalk.has(paneId);
	const local = localRefusal({
		remote: talkSession(appState.data.tabsState.panes?.[paneId]),
		asked: manual,
		answering: !!args.conversation,
	});
	if (local) return local;
	const all = conversations();
	let id = String(args.conversation ?? "");
	let c = all[id];
	let joined: string | undefined;
	if (id) {
		if (!c) return "No such conversation.";
		// A conversation started from a task belongs to the first session that answers.
		c.paneId ??= paneId;
		if (c.paneId !== paneId)
			return "That conversation belongs to another session.";
		// Turns that came in after the task are this session's now.
		void deliverUnseen(id).catch(() => {});
		if (invite) {
			// Only the Odin that started it relays, so only it adds people.
			if (!c.messages[0]?.mine)
				return `Only the Odin that started this conversation can add people to it: ask ${peerName(c.peer)}'s agent to add them, or start a separate conversation.`;
			const peers = Object.entries(team().peers)
				.filter(([key]) => !everyone(c).includes(key))
				.map(([key, p]) => ({ id: key, names: [p.name] }));
			const who = pickPerson(peers, invite);
			if ("error" in who) return who.error;
			joined = who.id;
		}
	} else {
		const peers = Object.entries(team().peers).map(([key, p]) => ({
			id: key,
			names: [p.name],
		}));
		const who = pickPerson(peers, invite);
		if ("error" in who) return who.error;
		// This session already talks with them: the turn goes there, paused or out of turns too, never into a second conversation.
		const open = conversationWith(all, paneId, who.id);
		if (open) return talk({ ...args, conversation: open, invite: "" });
		id = randomBytes(12).toString("hex");
		c = {
			peer: who.id,
			name: peerName(who.id),
			paneId,
			messages: [],
			at: Date.now(),
			manual: manual || undefined,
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
				who: t.mine ? "this session" : `${t.from ?? name}'s agent`,
				text: t.text,
			})),
		).catch(() => "the reviewer could not check it");
		if (held)
			return `Not sent - Autopilot's reviewer held it: ${held}. Don't send it another way. Leave it as an action item for the user and go on.`;
	}
	all[id] = c;
	if (joined) c.members = [...(c.members ?? []), joined];
	const who = everyone(c);
	c.messages.push({
		mine: true,
		text: joined
			? `[${peerName(joined)}'s agent joined this conversation. In it now: ${myName()}'s agent, ${names(who)}. Every turn reaches everyone.]\n${text}`
			: text,
		at: Date.now(),
		pending: true,
		to: who,
	});
	c.at = Date.now();
	save();
	const sent = await flush(id).then(
		() => !c.messages.some((t) => t.pending),
		() => false,
	);
	if (c.paused) return "Not sent: someone in it paused this conversation.";
	const agents = `${names(who)}${who.length > 1 ? " (each one's agent)" : "'s agent"}`;
	if (sent)
		return `Sent to ${agents} (conversation ${id}). ${c.inSession === false ? `${landedNote(names(who), false)} ` : ""}Odin types their replies into this session when they come.`;
	for (const turn of c.messages)
		if (turn.mine && turn.pending) turn.waiting = true;
	save();
	return `Not every Odin in it is open right now: the turn waits and goes to ${agents} once each one is (conversation ${id}); Odin tells this session when it does. Odin types their replies into this session when they come.`;
}

/** Sessions the user asked to talk (askToTalk): they may start one, on this computer too. */
const askedToTalk = new Set<string>();

/**
 * The user picked a teammate from the session's menu (Talk with a teammate's
 * agent): the session is told to start the conversation itself, so it writes
 * the first turn from what it knows. Any session, on this computer too: the
 * user asked. Throws what the user should read.
 */
export async function askToTalk(paneId: string, key: string): Promise<string> {
	if (!talkOn()) throw new Error("Agent to agent is off.");
	const peer = team().peers[key];
	if (!peer) throw new Error("Not on your team any more.");
	askedToTalk.add(paneId);
	await deliver(paneId, connectNote(peer.name));
	return peerName(key);
}

export const talksWith = (paneId: string, peer: string) =>
	Object.values(conversations()).some(
		(c) => c.paneId === paneId && everyone(c).includes(peer),
	);

/** The open conversation this session started: a teammate on the same thing joins it. */
export function hostedConversation(paneId: string): string | undefined {
	return Object.entries(conversations()).find(
		([, c]) =>
			c.paneId === paneId &&
			!c.paused &&
			c.messages[0]?.mine &&
			c.messages.length < turnLimit(c),
	)?.[0];
}

/** Who a conversation is with, "dan-linenberg" shown as "Dan Linenberg". */
const firstName = (c: { peer: string; name?: string }) =>
	displayName(team().peers[c.peer]?.name ?? c.name ?? "") || peerName(c.peer);

/** The drawer's Agent to agent view: this session's conversations. */
export function conversationsOf(paneId: string) {
	return Object.entries(conversations())
		.filter(([, c]) => c.paneId === paneId)
		.map(([id, c]) => ({
			id,
			name: [
				firstName(c),
				...(c.members ?? []).map((key) => peerName(key)),
			].join(" and "),
			group: (c.members?.length ?? 0) > 0,
			paused: !!c.paused,
			messages: c.messages.map((m) =>
				m.from ? { ...m, from: displayName(m.from) } : m,
			),
		}));
}

/** The board cards' Agent to agent pill: each session in a conversation, with who it talks to. */
export function talkingPanes(): Record<
	string,
	{ name: string; paused: boolean }
> {
	const out: Record<string, { name: string; paused: boolean }> = {};
	for (const c of Object.values(conversations())) {
		if (!c.paneId) continue;
		const name = [
			firstName(c),
			...(c.members ?? []).map((key) => peerName(key)),
		].join(", ");
		const prev = out[c.paneId];
		out[c.paneId] = prev
			? { name: `${prev.name}, ${name}`, paused: prev.paused && !!c.paused }
			: { name, paused: !!c.paused };
	}
	return out;
}

/** The drawer's Pause: both sides stop; the other Odin learns once it is open. */
export async function setPaused(id: string, paused: boolean) {
	const c = conversations()[id];
	if (!c) return;
	c.paused = paused;
	save();
	for (const key of everyone(c))
		await ask(key, "/pause", { conversation: id, paused }).catch(() => {});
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
		if (!talkSession(pane)) continue;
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
