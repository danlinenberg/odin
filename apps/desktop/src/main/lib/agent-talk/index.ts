import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ODIN_HOME_DIR } from "main/lib/app-environment";
import { isLongTurn, type TurnSummary } from "shared/agent-turn";
import { deliver } from "./deliver";
import {
	type Digest,
	digestPrompt,
	handledPrompt,
	parseDigest,
	parseHandled,
	parseTurnSummaries,
} from "./digest";
import {
	cleanName,
	cleanNames,
	connectedMineNote,
	connectedNote,
	connectNote,
	contactNote,
	conversationWith,
	decisionNote,
	deliveredNote,
	isSettled,
	landedNote,
	localRefusal,
	mayAnswer,
	maySettle,
	notRelated,
	notSentNote,
	outOfTurns,
	pickPerson,
	prLinks,
	questionNote,
	quietSince,
	repliesNote,
	secretIn,
	sendTurns,
	talkNote,
	talkTask,
	teammateFor,
	tellNote,
	tellsDecisions,
	toldToTell,
	turnRefusal,
	unanswered,
	withdrawable,
} from "./logic";
import { displayName } from "./overlap-logic";
import {
	type OverviewInput,
	overviewPrompt,
	overviewText,
	overviewTurn,
	parseOverview,
} from "./overview";
import {
	ask,
	handle,
	keepLine,
	myName,
	peerName,
	syncSlackNames,
	talkOn,
	talkSession,
	team,
	teamPeople,
} from "./peers";

/**
 * Agent to agent (Settings on the Agent to agent page): a session talks with
 * a teammate's Odin session, turn by turn, over the encrypted line in
 * ./peers.ts. Every turn is kept here, so both people watch and pause the
 * conversation in the session's drawer. A turn to a teammate whose Odin is
 * closed waits and goes once it answers.
 *
 * A conversation a teammate's agent starts (no mutual match behind it) is a
 * question to me, not to one session: it waits until I let it in (Huginn's
 * bubble, the Agent to agent page). Then Odin asks every open session of
 * mine that may know, each answers for itself, and the asker may connect
 * the conversation with one of them. With none, Odin answers from an overview
 * of all my work, and what that leaves open goes on my task list. The same
 * happens on its own when the session that had their question is closed
 * before it answered.
 *
 * I can also ask a teammate's agent myself, with no session of mine: the
 * answer stays on the Agent to agent page, where I read it and write back.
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
	/** Their turn, or my own words, not yet typed into a session or put on my list. */
	unseen?: boolean;
	/** Mine: the session was told it waits, so it hears when a retry delivers it. */
	waiting?: boolean;
	/** The session that wrote it: one of mine, or one of theirs when they say. */
	session?: { id: string; title: string };
	/** A notice from Odin itself (let in, declined, who it asks), not an agent's turn. */
	odin?: boolean;
	/** The person wrote it on the Agent to agent page, not their agent. */
	user?: boolean;
	/** A long turn in one line, by Claude; null when Claude gave none. */
	summary?: TurnSummary | null;
};
export type Conversation = {
	peer: string;
	/** More teammates in it: I started it, so my Odin relays every turn between them. */
	members?: string[];
	/** Names of the others in a group a teammate started, as their Odin last said. */
	others?: string[];
	/** Their name when it started: still shown after they leave the team. */
	name?: string;
	paneId?: string;
	messages: Turn[];
	paused?: boolean;
	/** Its first turn is on my task list, waiting for a session to answer it. */
	tasked?: boolean;
	/** Their question, waiting for me to let it in, or my answer to it. */
	question?: "waiting" | "allowed" | "declined";
	/** My sessions Odin asked their question: each may answer, until one is connected. */
	asked?: string[];
	/** Odin looked for an answer in the overview of my work: up to which turn, and what it sent. */
	overview?: { at: number; answer?: string };
	/** The session of theirs I connected this conversation with. */
	connected?: { id: string; title: string };
	/** Their Odin's last answer: my turn went into a session of theirs. */
	inSession?: boolean;
	/** A user asked for it (Talk with a teammate's agent): it may reach a session on this computer, once let in. */
	manual?: boolean;
	/** What it came to, by Claude, for the Agent to agent page. */
	digest?: Digest;
	/** When I marked it done on the page: a newer turn brings it back. */
	doneAt?: number;
	/** Odin marked it done, not me: what showed that nothing is left. */
	doneWhy?: string;
	/** When I brought it back: Odin leaves it there until a newer turn. */
	reopenedAt?: number;
	/** I took it back, but they had already let it in: it stays. */
	kept?: boolean;
	at: number;
};

export { deliver };

const statePath = () => join(ODIN_HOME_DIR, "agent-talk.json");

/** Sessions told their task came from a teammate, and since when Odin tells them. */
type Contacts = { since: number; told: Record<string, number> };

let memory: Record<string, Conversation> | null = null;
let contacts: Contacts | null = null;
/** Asks I took back, until every Odin they may have reached has dropped them. */
let withdrawn: Record<string, Conversation> = {};
function conversations(): Record<string, Conversation> {
	if (memory) return memory;
	try {
		const file = JSON.parse(readFileSync(statePath(), "utf8"));
		memory = file.conversations ?? {};
		contacts = file.contacts ?? null;
		withdrawn = file.withdrawn ?? {};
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
	for (const list of [all, withdrawn])
		for (const [id, c] of Object.entries(list))
			if (c.at < Date.now() - KEEP_MS) delete list[id];
	if (contacts)
		for (const [pane, at] of Object.entries(contacts.told))
			if (at < Date.now() - KEEP_MS) delete contacts.told[pane];
	mkdirSync(ODIN_HOME_DIR, { recursive: true });
	writeFileSync(
		statePath(),
		JSON.stringify({ conversations: all, contacts, withdrawn }),
		{ mode: 0o600 },
	);
}

/** True once the window took the task: it doesn't while Settings is open. */
async function addTask(text: string): Promise<boolean> {
	const { askRenderer } = await import("main/lib/notifications/server");
	return typeof (await askRenderer("add", { text })) === "string";
}

/** I asked it myself: no session of mine is in it, and I read the answers on the Agent to agent page. */
const asksMyself = (c: Conversation) => !c.paneId && !!c.messages[0]?.mine;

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
					session: turn.mine ? turn.session : undefined,
					odin: turn.odin || undefined,
					user: turn.user || undefined,
					others: c.members?.length
						? everyone(c)
								.filter((k) => k !== key)
								.map(peerName)
						: undefined,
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

/** What a session of mine reads for their turn: who wrote it, and from which session of theirs. */
function said(turn: Turn): string {
	if (turn.odin)
		return `[A note from their Odin, not their agent] ${turn.text}`;
	if (turn.user)
		return `[They wrote this themselves, not their agent]\n${turn.text}`;
	if (turn.session)
		return `[From their session "${turn.session.title}"]\n${turn.text}`;
	return turn.text;
}

/** One of the window's lists; empty when it can't answer (Settings is open). */
async function windowList<T>(action: string): Promise<T[]> {
	const { askRenderer } = await import("main/lib/notifications/server");
	try {
		const list = JSON.parse((await askRenderer(action, {}, 5_000)) ?? "[]");
		return Array.isArray(list) ? list : [];
	} catch {
		return [];
	}
}

/** The past sessions their question is about; none when the search fails, as the overview still answers. */
async function pastOn(c: Conversation) {
	const { pastSessions } = await import("./past-sessions");
	// The newest turn first: a long question is cut at its end.
	const question = c.messages
		.filter((t) => !t.mine && !t.odin)
		.map((t) => t.text)
		.reverse()
		.join("\n\n");
	return pastSessions(question).catch((error) => {
		console.warn("[agent-talk] past sessions", error?.message ?? error);
		return [];
	});
}

/**
 * Claude's answer to a conversation from the overview of my work. Null when
 * there is none, or when it may not go: no session of mine wrote or read it,
 * so the reviewer that checks Autopilot's turns always checks it.
 */
async function askOverview(c: Conversation) {
	const { appState } = await import("main/lib/app-state");
	const { askSonnet } = await import("./overlap");
	const { judgeGsdTalk } = await import("main/lib/gsd-judge");
	const me = displayName(myName());
	const thread = c.messages.map((t) => ({
		who: t.odin
			? "Note from Odin"
			: t.mine
				? t.user
					? me
					: `${me}'s side`
				: `${t.from ?? peerName(c.peer)}${t.user ? "" : "'s agent"}`,
		text: t.text,
	}));
	const [projects, tasks, past] = await Promise.all([
		windowList<OverviewInput["projects"][number]>("projects"),
		windowList<OverviewInput["tasks"][number]>("tasks"),
		c.question === "allowed" ? pastOn(c) : [],
	]);
	const found = parseOverview(
		await askSonnet(
			overviewPrompt(
				me,
				new Date().toISOString().slice(0, 10),
				thread,
				overviewText({
					panes: Object.values(appState.data.tabsState.panes ?? {}),
					projects,
					tasks,
					past,
				}),
			),
		),
	);
	if (!found?.answer) return found;
	const text = overviewTurn(me, found);
	if (secretIn(text) || (await judgeGsdTalk(text, thread))) return null;
	return found;
}

/**
 * Their turns no session of mine has: Odin answers from the overview of my
 * work, once per turn. True when that settles them; else what is left goes
 * on my list, and their agent hears so.
 */
async function answeredFromOverview(
	c: Conversation,
	unseen: Turn[],
): Promise<boolean> {
	const last = unseen.at(-1);
	if (!last || last.at <= (c.overview?.at ?? 0)) return false;
	const me = displayName(myName());
	const found = outOfTurns(c) ? null : await askOverview(c).catch(() => null);
	c.overview = { at: last.at };
	// Paused while Claude was writing: nothing more goes out.
	if (c.paused) return false;
	if (found?.answer) {
		c.overview.answer = found.answer;
		c.messages.push({
			mine: true,
			text: overviewTurn(me, found),
			at: Date.now(),
			pending: true,
			to: everyone(c),
		});
		c.at = Date.now();
		return !found.open;
	}
	// A thanks or a DONE after an answer asks nothing: it is no task.
	if (found && !found.open && c.messages.some((t) => t.mine && !t.odin))
		return true;
	notice(
		c,
		`An overview of ${me}'s work doesn't answer it. It's on their task list now, and gets an answer once they start it.`,
	);
	return false;
}

/** Conversations whose sessions Claude is picking right now: nothing is delivered until it has. */
const picking = new Set<string>();

/**
 * Their turns, and my own words, into the conversation's session; a question I let in goes to
 * each session of mine Odin asked. One none of mine took is answered from the
 * overview of my work, and what that leaves open goes onto my list until a
 * session answers. Nothing goes anywhere while their question waits for me.
 * What can't land now is kept for the next try.
 */
async function deliverUnseen(id: string): Promise<void> {
	let wrote = false;
	await inTurn(id, async () => {
		const c = conversations()[id];
		if (!c || c.question === "waiting" || c.question === "declined") return;
		// Kept for whoever takes it next (askAgainWhenGone).
		if (picking.has(id) || (await sessionGone(c))) return;
		const name = peerName(c.peer);
		// Fixed here: a turn that comes in while Claude answers gets its own delivery.
		const unseen = c.messages.filter((t) => t.unseen);
		if (!c.paneId && !c.asked?.length && !c.tasked) {
			const before = c.messages.length;
			const settled = await answeredFromOverview(
				c,
				unseen.filter((t) => !t.mine),
			);
			wrote = c.messages.length > before;
			if (settled) for (const turn of unseen) turn.unseen = false;
			save();
			if (settled) return;
		}
		for (const turn of unseen) {
			const who = turn.from ?? name;
			if (turn.mine) {
				// On my list: the session that takes it gets my words then.
				if (c.tasked && !c.paneId) break;
				const note = tellNote(id, people(c).join(" and "), turn.text);
				if (c.paneId) await deliver(c.paneId, note);
				else
					for (const pane of c.asked ?? [])
						await deliver(pane, note).catch(() => {});
			} else if (c.paneId)
				await deliver(c.paneId, talkNote(id, who, said(turn)));
			else if (c.asked?.length)
				for (const pane of c.asked)
					await deliver(pane, questionNote(id, who, said(turn))).catch(
						() => {},
					);
			else if (c.tasked) break;
			else if (await addTask(talkTask(id, who, said(turn), c.overview?.answer)))
				c.tasked = true;
			else break;
			turn.unseen = false;
			save();
		}
	});
	if (wrote) await flush(id);
}

/** A session's name as its card shows it. */
async function paneTitle(paneId: string): Promise<string> {
	const { appState } = await import("main/lib/app-state");
	const pane = appState.data.tabsState.panes?.[paneId];
	return (
		cleanName(pane?.userTitle ?? pane?.odinTaskTitle ?? pane?.name) ||
		"a session"
	);
}

/** Odin's own line in a conversation, to everyone in it. */
function notice(c: Conversation, text: string) {
	c.messages.push({
		mine: true,
		odin: true,
		text,
		at: Date.now(),
		pending: true,
		to: everyone(c),
	});
	c.at = Date.now();
}

/** A sender's session, as their Odin said it. */
function theirSession(value: unknown): Turn["session"] {
	if (!value || typeof value !== "object") return undefined;
	const { id, title } = value as Record<string, unknown>;
	if (typeof id !== "string" || !id || id.length > 100) return undefined;
	return { id, title: cleanName(title) || "a session" };
}

handle("/talk", async (key, body) => {
	const id = String(body.conversation ?? "");
	const text = typeof body.text === "string" ? body.text.slice(0, 8000) : "";
	if (!ID.test(id) || !text.trim()) throw new Error("bad turn");
	const all = conversations();
	// They answered before my withdrawal reached them: it is a conversation again.
	if (withdrawn[id] && everyone(withdrawn[id]).includes(key)) restore(id);
	let c = all[id];
	if (c && !everyone(c).includes(key)) throw new Error("not theirs");
	if (c?.paused) return { paused: true };
	if (!c) {
		// A mutual yes already let them in; anything else is a question that waits for me.
		const { matchedPane } = await import("./overlap");
		const paneId = matchedPane(key);
		c = all[id] = {
			peer: key,
			name: peerName(key),
			paneId,
			messages: [],
			at: 0,
			manual: body.manual === true || undefined,
			question: paneId ? undefined : "waiting",
		};
	}
	// A group I started: the turn goes on to everyone else in it.
	const others = everyone(c).filter((k) => k !== key);
	const relayed = typeof body.from === "string" ? cleanName(body.from) : "";
	const group = (c.members?.length ?? 0) > 0;
	// Theirs to say only in a conversation they started; older Odins don't.
	if (!c.messages[0]?.mine) c.others = cleanNames(body.others) ?? c.others;
	c.messages.push({
		mine: false,
		text,
		at: Date.now(),
		unseen: !asksMyself(c) || undefined,
		session: theirSession(body.session),
		odin: body.odin === true || undefined,
		user: body.user === true || undefined,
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
	return { inSession: !!c.paneId || asksMyself(c) };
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
		return "Agent to agent is off. The user turns it on in Settings on the Agent to agent page.";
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
		const may = mayAnswer(c, paneId);
		if (!may) {
			// Their question: the asker waits on my sessions' answers.
			if (!c.messages[0]?.mine)
				await tellNotSent(
					id,
					c,
					paneId,
					"the conversation is with another session of theirs",
				);
			return "That conversation belongs to another session.";
		}
		// A conversation started from a task belongs to the first session that answers it.
		if (may === "claim") c.paneId = paneId;
		if (may === "asked" && notRelated(text)) return notMine(id, c, paneId);
		// Turns that came in after the task are this session's now.
		void deliverUnseen(id).catch(() => {});
		if (invite) {
			// Only the Odin that started it relays, so only it adds people.
			if (!c.messages[0]?.mine)
				return `Only the Odin that started this conversation can add people to it: ask ${peerName(c.peer)}'s agent to add them, or start a separate conversation.`;
			const peers = teamPeople().filter((p) => !everyone(c).includes(p.id));
			const who = pickPerson(peers, invite);
			if ("error" in who) return who.error;
			joined = who.id;
		}
	} else {
		const who = pickPerson(teamPeople(), invite);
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
	const answering = all[id] === c;
	const why = turnRefusal(c, text);
	if (why) {
		if (answering && secretIn(text))
			await tellNotSent(
				id,
				c,
				paneId,
				"it looked like it held a key, token or password",
			);
		return why;
	}
	// Autopilot: nobody is watching, so the adversarial reviewer decides
	// whether the turn goes out. No verdict is no turn.
	const { inGsdMode, ownMessagesIn } = await import("main/lib/gsd-guard");
	if (inGsdMode(paneId)) {
		const { judgeGsdTalk } = await import("main/lib/gsd-judge");
		const name = peerName(c.peer);
		const held = await judgeGsdTalk(
			text,
			c.messages.map((t) => ({
				who: t.user
					? t.mine
						? "the user of this session"
						: (t.from ?? name)
					: t.mine
						? "this session"
						: `${t.from ?? name}'s agent`,
				text: t.text,
			})),
			await pickedToTell(paneId, c),
			{
				name: displayName(myName()),
				said: await ownMessagesIn(paneId).catch(() => []),
			},
		).catch(() => "the reviewer could not check it");
		if (held) {
			// The asker hears it was held, never what it said or why the reviewer held it.
			if (answering)
				await tellNotSent(
					id,
					c,
					paneId,
					`Autopilot held it for ${myName()} to check`,
				);
			return `Not sent - Autopilot's reviewer held it: ${held}. ${answering ? "Odin told them it was held, without its text. " : ""}Don't send it another way. Leave it as an action item for the user and go on.`;
		}
	}
	all[id] = c;
	if (joined) c.members = [...(c.members ?? []), joined];
	const who = everyone(c);
	c.messages.push({
		mine: true,
		text: joined
			? `[${peerName(joined)}'s agent was added to this conversation. In it now: ${myName()}'s agent, ${names(who)}. Every turn reaches everyone.]\n${text}`
			: text,
		at: Date.now(),
		pending: true,
		to: who,
		session: { id: paneId, title: await paneTitle(paneId) },
	});
	c.at = Date.now();
	save();
	const sent = await flush(id).then(
		() => !c.messages.some((t) => t.pending),
		() => false,
	);
	if (c.paused) return "Not sent: someone in it paused this conversation.";
	const readers = [...who.map(peerName), ...(c.others ?? [])];
	const agents = `${readers.join(", ")}${readers.length > 1 ? " (each one's agent)" : "'s agent"}`;
	if (sent)
		return `Sent to ${agents} (conversation ${id}).${c.inSession === false ? ` ${landedNote(names(who), false)}` : ""}${repliesNote(text)}`;
	for (const turn of c.messages)
		if (turn.mine && turn.pending) turn.waiting = true;
	save();
	return `Not every Odin in it is open right now: the turn waits and goes to ${agents} once each one is (conversation ${id}); Odin tells this session when it does.${repliesNote(text)}`;
}

/**
 * A reply this session wrote to a conversation that did not go: everyone in
 * it hears why from Odin, so the asker doesn't wait for it forever. Not
 * while paused or out of turns, and not twice in a row.
 */
async function tellNotSent(
	id: string,
	c: Conversation,
	paneId: string,
	why: string,
) {
	if (c.paused || outOfTurns(c)) return;
	const text = notSentNote(myName(), await paneTitle(paneId), why);
	if (c.messages.at(-1)?.text === text) return;
	notice(c, text);
	save();
	await flush(id).catch(() => {});
}

/**
 * An asked session said the question isn't about it: nothing goes to the
 * asker. When none of the asked sessions knew, it is a question no session
 * took: the overview of my work, then my list.
 */
async function notMine(id: string, c: Conversation, paneId: string) {
	c.asked = c.asked?.filter((p) => p !== paneId);
	if (c.asked?.length) {
		save();
		return "Not sent: Odin's other picks still answer.";
	}
	c.asked = undefined;
	for (const t of c.messages) if (!t.mine) t.unseen = true;
	save();
	// On its own: Claude reads the overview for a while, and this session waits for its answer.
	void deliverUnseen(id).catch((error) =>
		console.warn("[agent-talk] deliver", error?.message ?? error),
	);
	return "Not sent. None of the sessions Odin asked knew: Odin answers from an overview of the user's work, and what that leaves open goes on their task list.";
}

/** Sessions the user asked to talk (askToTalk): they may start one, on this computer too. */
const askedToTalk = new Set<string>();

/**
 * The user picked a teammate from the session's menu (Talk with a teammate's
 * agent): the session is told to start the conversation itself, so it writes
 * the first turn from what it knows. Any session, on this computer too: the
 * user asked. Throws what the user should read.
 */
export async function askToTalk(
	paneId: string,
	key: string,
	about?: string,
): Promise<string> {
	if (!talkOn()) throw new Error("Agent to agent is off.");
	if (!team().peers[key]) throw new Error("Not on your team any more.");
	askedToTalk.add(paneId);
	await deliver(paneId, connectNote(peerName(key), about));
	return peerName(key);
}

/**
 * My own question to a teammate's agent (Ask a teammate's agent), with no
 * session of mine in it. Throws what the user should read.
 */
export function askMyself(key: string, about: string): string {
	if (!talkOn()) throw new Error("Agent to agent is off.");
	if (!team().peers[key]) throw new Error("Not on your team any more.");
	const id = randomBytes(12).toString("hex");
	say(
		id,
		{
			peer: key,
			name: peerName(key),
			messages: [],
			at: Date.now(),
			manual: true,
		},
		about,
	);
	return id;
}

/** My own words to everyone's agent, my session's too. What can't land now goes with the tick. */
function say(id: string, c: Conversation, text: string) {
	// No messages: my own turn starts the agents' count again, so it may go when they are out of turns.
	const why = turnRefusal({ ...c, messages: [] }, text);
	if (why) throw new Error(why);
	conversations()[id] = c;
	c.messages.push({
		mine: true,
		user: true,
		text,
		at: Date.now(),
		pending: true,
		to: everyone(c),
		unseen: (c.messages.length > 0 && !asksMyself(c)) || undefined,
	});
	c.at = Date.now();
	save();
	void flush(id).catch((error) =>
		console.warn("[agent-talk] say", error?.message ?? error),
	);
	void deliverUnseen(id).catch((error) =>
		console.warn("[agent-talk] deliver", error?.message ?? error),
	);
}

/** Their questions waiting for me to let them in: Huginn's bubble and the Agent to agent page. */
export function waitingQuestions() {
	return Object.entries(conversations())
		.filter(([, c]) => c.question === "waiting")
		.map(([id, c]) => ({
			id,
			name: firstName(c),
			text: c.messages.find((t) => !t.mine)?.text ?? "",
			at: c.at,
		}));
}

/**
 * My answer to their question. Yes: Odin asks every open session of mine
 * that may know and tells them which, or answers from the overview of my work
 * when none does. `closed`: it was in already, and the session that had it is gone.
 * No: they're told, and the conversation is paused on both sides.
 */
export async function answerQuestion(
	id: string,
	allow: boolean,
	closed = false,
) {
	const c = conversations()[id];
	if (!c || c.question !== "waiting") return;
	const me = myName();
	if (!allow) {
		c.question = "declined";
		notice(c, `${me} said no to this question for now.`);
		save();
		await flush(id).catch(() => {});
		await setPaused(id, true);
		return;
	}
	c.question = "allowed";
	picking.add(id);
	save();
	const question = c.messages
		.filter((t) => !t.mine)
		.map((t) => t.text)
		.join("\n\n");
	const { relatedPanes } = await import("./overlap");
	const panes = await relatedPanes(question)
		.catch(() => [])
		.finally(() => picking.delete(id));
	const letIn = closed
		? `The session of ${me} that had your question is closed`
		: `${me} let your question in`;
	if (panes.length) {
		c.asked = panes;
		const titles = await Promise.all(panes.map(paneTitle));
		notice(
			c,
			`${letIn}. Asking ${panes.length === 1 ? "their session" : `${panes.length} of their sessions`} that may know: ${titles.map((t) => `"${t}"`).join(", ")}. Each answers for itself; the user can connect your session with one of them.`,
		);
	} else
		notice(
			c,
			`${letIn}, ${closed ? "and" : "but"} no open session of theirs works on it. Looking for an answer in their finished sessions and an overview of their work.`,
		);
	save();
	await flush(id).catch(() => {});
	await deliverUnseen(id).catch(() => {});
}

/**
 * The user connects my conversation with the one session of theirs that
 * answered best: from then on only it gets the turns, as if it had started it.
 */
export async function connectSession(id: string, session: string) {
	const c = conversations()[id];
	const turn = c?.messages.find((t) => !t.mine && t.session?.id === session);
	if (!c || !turn?.session)
		throw new Error("No such session in this conversation.");
	await ask(c.peer, "/connect", { conversation: id, session });
	c.connected = turn.session;
	save();
	if (c.paneId)
		await deliver(
			c.paneId,
			connectedMineNote(id, peerName(c.peer), turn.session.title),
		).catch(() => {});
}

handle("/connect", async (key, body) => {
	const id = String(body.conversation ?? "");
	const session = String(body.session ?? "");
	const c = conversations()[id];
	if (!c || !everyone(c).includes(key)) throw new Error("no such conversation");
	if (c.paneId === session) return {};
	if (c.paneId || !c.asked?.includes(session))
		throw new Error("not a session they can connect");
	c.paneId = session;
	c.asked = undefined;
	save();
	await deliver(session, connectedNote(id, peerName(key))).catch(() => {});
	return {};
});

/** The session a conversation is in, or every one Odin asked, was taken off the board: nobody of mine reads it. */
async function sessionGone(c: Conversation): Promise<boolean> {
	const mine = c.paneId ? [c.paneId] : (c.asked ?? []);
	if (!mine.length) return false;
	const { appState } = await import("main/lib/app-state");
	return mine.every((pane) => !appState.data.tabsState.panes?.[pane]);
}

/**
 * Their question whose session of mine is gone, asked again: Odin picks from
 * the sessions open now, or answers from the overview of my work.
 */
export async function askOthers(id: string) {
	const c = conversations()[id];
	const gone = !!c && !c.messages[0]?.mine && (await sessionGone(c));
	// Picking: the tick and my click came at once, and one of them has it.
	if (!c || !gone || picking.has(id))
		throw new Error("A session still has this conversation.");
	c.paneId = undefined;
	c.asked = undefined;
	c.tasked = undefined;
	c.overview = undefined;
	c.question = "waiting";
	// What my side has not answered yet is what the next session must read.
	for (const t of [...c.messages].reverse()) {
		if (t.mine && !t.odin && !t.user) break;
		if (!t.mine) t.unseen = true;
	}
	await answerQuestion(id, true, true);
}

/** Their question whose session of mine closed before it answered: asked again without my click. */
export async function askAgainWhenGone(id: string): Promise<void> {
	const c = conversations()[id];
	if (!c || c.messages[0]?.mine || !unanswered(c.messages)) return;
	if (c.paused || c.question === "declined") return;
	const last = c.messages.findLast((t) => !t.odin);
	if (c.doneAt && last && c.doneAt >= last.at) return;
	if (outOfTurns(c) || !(await sessionGone(c))) return;
	await askOthers(id);
}

/** They take back a question I have not let in: gone, as if never asked. */
handle("/withdraw", async (key, body) => {
	const id = String(body.conversation ?? "");
	const c = conversations()[id];
	if (!c) return {};
	if (c.peer !== key) throw new Error("not theirs");
	if (c.question !== "waiting") return { kept: true };
	delete conversations()[id];
	save();
	return {};
});

function restore(id: string) {
	const c = withdrawn[id];
	if (!c) return;
	delete withdrawn[id];
	// What had not gone out when I took it back stays unsent.
	c.messages = c.messages.map((t) => ({
		...t,
		pending: false,
		waiting: false,
	}));
	conversations()[id] = c;
}

/** Takes back an ask nobody answered: off my page now, off theirs once their Odin is open. */
async function withdraw(id: string): Promise<void> {
	const c = conversations()[id];
	if (!c || !withdrawable(c)) return;
	withdrawn[id] = c;
	delete conversations()[id];
	save();
	await sendWithdrawal(id);
}

/** Throws while an Odin it may have reached is closed: the tick tries again. */
const sendWithdrawal = (id: string) =>
	inTurn(id, async () => {
		const c = withdrawn[id];
		if (!c) return;
		// Also to one it seems not to have reached: only the answer may have been lost.
		const answers = await Promise.all(
			everyone(c).map((key) => ask(key, "/withdraw", { conversation: id })),
		);
		if (withdrawn[id] !== c) return;
		if (answers.some((a) => a.kept === true)) {
			c.kept = true;
			restore(id);
		} else delete withdrawn[id];
		save();
	});

/** Off my list on the Agent to agent page, until somebody writes in it again. An ask nobody answered is taken back. */
export function markDone(id: string, done: boolean) {
	const c = conversations()[id];
	if (!c) return;
	c.doneAt = done ? Date.now() : undefined;
	c.reopenedAt = done ? undefined : Date.now();
	c.doneWhy = undefined;
	save();
	if (done) void withdraw(id).catch(() => {});
}

/** My own words in a conversation: to their agent, and to my session in it. */
export function tellBoth(id: string, text: string) {
	const c = conversations()[id];
	if (!c || c.question === "waiting" || c.question === "declined")
		throw new Error("This conversation is not open.");
	say(id, c, text);
}

/** Wait this long after a turn before summing up, and after a failed try before another. */
const DIGEST_AFTER_MS = 60_000;
const DIGEST_RETRY_MS = 30 * 60_000;
const digestTried = new Map<string, number>();
let digesting = false;

/** Sums up each conversation that has new turns, one at a time. */
async function digestTick(): Promise<void> {
	const { askSonnet } = await import("./overlap");
	for (const [id, c] of Object.entries(conversations())) {
		const now = Date.now();
		const turns = c.messages.length;
		if (c.question === "waiting" || c.question === "declined") continue;
		// One written before Odin asked if it is over is asked again.
		const upToDate = c.digest?.turns === turns && c.digest.over !== undefined;
		const asked = [...c.messages];
		const toSum = asked.map(
			(t) =>
				!t.odin && !t.user && t.summary === undefined && isLongTurn(t.text),
		);
		if (upToDate && !toSum.includes(true)) continue;
		if (!turns || now - c.at < DIGEST_AFTER_MS) continue;
		if (now - (digestTried.get(id) ?? 0) < DIGEST_RETRY_MS) continue;
		digestTried.set(id, now);
		const me = displayName(myName());
		const prompt = digestPrompt(
			me,
			asked.map((t, i) => ({
				sum: toSum[i],
				who: t.odin
					? "Note from Odin"
					: t.mine
						? asksMyself(c) || t.user
							? me
							: `${me}'s agent`
						: `${displayName(t.from ?? peerName(c.peer))}${t.user ? "" : "'s agent"}`,
				text: t.text,
			})),
		);
		const answer = await askSonnet(prompt).catch(() => "");
		const digest = parseDigest(answer, turns);
		if (!digest) continue;
		digestTried.delete(id);
		const summaries = parseTurnSummaries(answer);
		asked.forEach((t, i) => {
			if (toSum[i]) t.summary = summaries[i + 1] ?? null;
		});
		// Asked for the summaries only: what it came to stays as you read it.
		if (!upToDate) c.digest = digest;
		save();
	}
}

/** What was last read of each conversation, so Claude is asked only when something new happened. */
const SETTLE_EVERY_MS = 10 * 60_000;
const settleTried = new Map<string, { at: number; since?: string }>();

/** What happened after a conversation's last turn: in my sessions in it, and to the pull requests it names. */
async function sinceThen(c: Conversation, waits: string): Promise<string> {
	const { appState } = await import("main/lib/app-state");
	const { transcriptTail } = await import(
		"main/lib/claude-sessions/claude-sessions"
	);
	const { sharedPullRequestState } = await import(
		"lib/trpc/routers/terminal/pr-state"
	);
	const lastAt = c.messages.findLast((t) => !t.odin)?.at ?? c.at;
	const me = displayName(myName());
	const out: string[] = [];
	for (const id of c.paneId ? [c.paneId] : (c.asked ?? [])) {
		const pane = appState.data.tabsState.panes?.[id];
		if (!pane) continue;
		const tail = pane.claudeSessionId
			? await transcriptTail({ sessionId: pane.claudeSessionId }).catch(
					() => [],
				)
			: [];
		// A reply's end says what is still open.
		for (const m of tail
			.filter((m) => m.at && Date.parse(m.at) > lastAt)
			.slice(-10))
			out.push(
				`[${m.role === "user" ? `Typed into ${me}'s session` : `${me}'s agent`}] ${m.text.slice(-2000)}`,
			);
		if (pane.completed) out.push(`${me} marked that session as finished.`);
	}
	const text = [...c.messages.map((t) => t.text), waits, ...out].join("\n");
	for (const url of prLinks(text)) {
		const pr = await sharedPullRequestState(url).catch(() => null);
		if (pr)
			out.push(
				`Pull request ${url} "${pr.title ?? ""}" is ${pr.state.toLowerCase()}${pr.state === "OPEN" && pr.approved ? " and approved" : ""}.`,
			);
	}
	return out.join("\n\n");
}

/** Marks done each conversation with nothing left for me, or for anyone. */
export async function settleTick(): Promise<void> {
	const { askSonnet } = await import("./overlap");
	for (const [id, c] of Object.entries(conversations())) {
		const may = maySettle(c);
		if (!may || !c.digest) continue;
		const turns = c.messages.length;
		let why: string | null = "Nothing was left for anyone to do.";
		if (may !== "over") {
			const tried = settleTried.get(id);
			if (tried && Date.now() - tried.at < SETTLE_EVERY_MS) continue;
			settleTried.set(id, { ...tried, at: Date.now() });
			const since = await sinceThen(c, may.waits);
			if (!since || since === tried?.since) continue;
			const said = await askSonnet(
				handledPrompt(displayName(myName()), may.waits, c.digest, since),
			).catch(() => null);
			if (said === null) continue;
			settleTried.set(id, { at: Date.now(), since });
			why = parseHandled(said);
		}
		// Meanwhile somebody wrote, or I pressed Done or Bring back.
		if (!why || c.messages.length !== turns || !maySettle(c)) continue;
		if (conversations()[id] !== c) continue;
		c.doneAt = Date.now();
		c.doneWhy = why;
		save();
	}
}

/** Every conversation, for the Agent to agent page: newest first, with the session each is in. */
export async function allConversations() {
	const out = [];
	for (const [id, c] of Object.entries(conversations()).sort(
		([, a], [, b]) => b.at - a.at,
	))
		out.push({
			...shown(id, c),
			paneId: c.paneId,
			// A session that is gone keeps the name its own turns gave it.
			session: !c.paneId
				? undefined
				: (await sessionGone(c))
					? c.messages.findLast((t) => t.mine && t.session)?.session?.title
					: await paneTitle(c.paneId),
			sessionGone: await sessionGone(c),
			outOfTurns: outOfTurns(c),
			withdrawable: withdrawable(c),
			doneAt: c.doneAt,
			doneWhy: c.doneWhy,
			question: c.question,
			tasked: c.tasked,
			asked: c.asked ? await Promise.all(c.asked.map(paneTitle)) : undefined,
			at: c.at,
		});
	return out;
}

export const talksWith = (paneId: string, peer: string) =>
	Object.values(conversations()).some(
		(c) => c.paneId === paneId && everyone(c).includes(peer),
	);

/** This session's latest conversation with that teammate. */
export const conversationOf = (paneId: string, peer: string) =>
	conversationWith(conversations(), paneId, peer);

/** The open conversation this session started: a teammate on the same thing joins it. */
export function hostedConversation(paneId: string): string | undefined {
	return Object.entries(conversations()).find(
		([, c]) =>
			c.paneId === paneId && !c.paused && c.messages[0]?.mine && !outOfTurns(c),
	)?.[0];
}

/** Who a conversation is with, "dan-linenberg" shown as "Dan Linenberg". */
const firstName = (c: { peer: string; name?: string }) =>
	team().peers[c.peer] || !c.name ? peerName(c.peer) : displayName(c.name);

/** Everyone in a conversation besides me, by name: also those in a group a teammate started. */
const people = (c: Conversation) => [
	firstName(c),
	...(c.members ?? []).map(peerName),
	...(c.others ?? []),
];

/** One conversation as the drawer and the Agent to agent page show it. */
function shown(id: string, c: Conversation) {
	return {
		id,
		name: people(c).join(" and "),
		group: people(c).length > 1,
		myself: asksMyself(c),
		paused: !!c.paused,
		settled: isSettled(c),
		connected: c.connected,
		quietSince: c.paused ? null : quietSince(c.messages, Date.now()),
		digest: c.digest,
		messages: c.messages.map((m) =>
			m.mine ? m : { ...m, from: m.from ? displayName(m.from) : firstName(c) },
		),
	};
}

/** The drawer's Agent to agent view: this session's conversations. */
export function conversationsOf(paneId: string) {
	return Object.entries(conversations())
		.filter(([, c]) => c.paneId === paneId || c.asked?.includes(paneId))
		.map(([id, c]) => shown(id, c));
}

/** The user's click that asked this session to tell them a decision, from its transcript. */
async function pickedToTell(paneId: string, c: Conversation) {
	const { appState } = await import("main/lib/app-state");
	const sessionId = appState.data.tabsState.panes?.[paneId]?.claudeSessionId;
	if (!sessionId) return undefined;
	const { transcriptTail } = await import(
		"main/lib/claude-sessions/claude-sessions"
	);
	const said = await transcriptTail({ sessionId }).catch(() => []);
	return toldToTell(said, c.messages, people(c).join(" and "));
}

/** Read with each prompt of this session: suggest telling the agents it is connected with what the user decides. */
export const decisionNotes = (paneId: string): string =>
	talkOn()
		? Object.entries(conversations())
				.filter(([, c]) => tellsDecisions(c, paneId))
				.map(([id, c]) => decisionNote(id, people(c).join(" and ")))
				.join("\n\n")
		: "";

/** The board cards' Agent to agent pill: each session in a conversation, with who it talks to. */
export function talkingPanes(): Record<
	string,
	{ name: string; quiet?: "paused" | "settled" }
> {
	const out: ReturnType<typeof talkingPanes> = {};
	for (const c of Object.values(conversations())) {
		const name = people(c).join(", ");
		const quiet = isSettled(c) ? "settled" : c.paused ? "paused" : undefined;
		for (const paneId of c.paneId ? [c.paneId] : (c.asked ?? [])) {
			const prev = out[paneId];
			out[paneId] = prev
				? {
						name: `${prev.name}, ${name}`,
						// Settled only when all are; one still going keeps the colour.
						quiet:
							prev.quiet === quiet ? quiet : prev.quiet && quiet && "paused",
					}
				: { name, quiet };
		}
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
	conversations();
	for (const id of Object.keys(withdrawn))
		await sendWithdrawal(id).catch(() => {});
	for (const [id, c] of Object.entries(conversations())) {
		// Its session was closed before anyone answered: nobody waits for it.
		if (withdrawable(c) && (await sessionGone(c))) {
			await withdraw(id).catch(() => {});
			continue;
		}
		// On its own: Claude picks the sessions, and that takes a while.
		void askAgainWhenGone(id).catch((error) =>
			console.warn("[agent-talk] ask again", error?.message ?? error),
		);
		if (!c.paused && c.messages.some((t) => t.pending))
			await flush(id).catch(() => {});
		// On its own: Claude may answer it from the overview, and that takes a while.
		if (c.messages.some((t) => t.unseen))
			void deliverUnseen(id).catch(() => {});
	}
	// On its own: a slow Slack must not hold up the turns.
	void syncSlackNames().catch((error) =>
		console.warn("[agent-talk] slack names", error?.message ?? error),
	);
	await tellContacts();
	const { overlapTick } = await import("./overlap");
	await overlapTick();
	// On its own: a slow Claude must not hold up the next tick's turns.
	if (!digesting) {
		digesting = true;
		void digestTick()
			.then(settleTick)
			.catch((error) => console.warn("[agent-talk] digest", error))
			.finally(() => {
				digesting = false;
			});
	}
}

/**
 * A session whose task came from a teammate's message learns it can ask
 * their agent. Once per session, and only sessions started since this was
 * first on, so turning it on doesn't type into every open one.
 */
async function tellContacts(): Promise<void> {
	const { appState } = await import("main/lib/app-state");
	const state = contactsState();
	const people = teamPeople();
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
