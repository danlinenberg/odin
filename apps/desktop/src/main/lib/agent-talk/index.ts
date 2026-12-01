import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	readOdinConfig,
	resolveSlackToken,
} from "lib/trpc/routers/odin-config";
import { slackUserNameById } from "lib/trpc/routers/slack";
import {
	createSlackClient,
	type SlackResponse,
} from "lib/trpc/routers/slack/slack-call";
import { appState } from "main/lib/app-state";
import {
	AGENT_CHANNEL,
	AGENT_MARK,
	announcedLink,
	announcement,
	type ChannelRules,
	channelRules,
	invitesMe,
	isAgentText,
	matchNote,
	newFromOthers,
	type Person,
	pickPerson,
	sharedLinks,
	type ThreadMessage,
	threadNote,
	turnRefusal,
} from "./logic";

/**
 * Agent conversations (Settings > Personalization > Agent conversations):
 * once a minute Odin reads #odin-to-odin, tells a session when another
 * person's Odin works on the same ticket or PR, and types each new message in
 * a thread into the session that talks there. Sessions post with
 * `action=talk` (talk below). Slack allows conversations.history and
 * .replies about once a minute each for Odin, so a tick spends one of each.
 */

const EVERY_MS = 60_000;
/** A thread nobody wrote in for a week is forgotten. */
const KEEP_MS = 7 * 24 * 3600_000;

interface TalkState {
	/** Thread ts -> the session that talks there, and the last message it got. */
	threads: Record<string, { paneId: string; seen: string; at: number }>;
	/** `paneId link` pairs already announced or already told about a match. */
	done: Record<string, number>;
}

const statePath = () => join(homedir(), ".odin", "agent-talk.json");

function loadState(): TalkState {
	try {
		return JSON.parse(readFileSync(statePath(), "utf8"));
	} catch {
		return { threads: {}, done: {} };
	}
}

function saveState(state: TalkState) {
	const cutoff = Date.now() - KEEP_MS;
	for (const [ts, t] of Object.entries(state.threads))
		if (t.at < cutoff) delete state.threads[ts];
	for (const [key, at] of Object.entries(state.done))
		if (at < cutoff) delete state.done[key];
	try {
		mkdirSync(join(homedir(), ".odin"), { recursive: true });
		writeFileSync(statePath(), JSON.stringify(state));
	} catch (error) {
		console.warn("[agent-talk] couldn't save state:", error);
	}
}

const slack = createSlackClient({
	fetch: (url, init) => fetch(url, init),
	sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});

const enabled = () => readOdinConfig().agentTalk?.on === true;

let me: { token: string; id: string } | null = null;
async function myId(token: string): Promise<string> {
	if (me?.token === token) return me.id;
	const res = await slack.call<SlackResponse & { user_id?: string }>(
		"auth.test",
		{},
		token,
	);
	me = { token, id: res.user_id ?? "" };
	return me.id;
}

let channel: {
	token: string;
	id: string;
	rules: ChannelRules;
	at: number;
} | null = null;
/** #odin-to-odin among the channels I'm in - joining it is how I opt in. */
async function findChannel(token: string) {
	if (channel?.token === token && Date.now() - channel.at < 3600_000)
		return channel;
	let cursor = "";
	do {
		const res = await slack.call<
			SlackResponse & {
				channels?: { id: string; name: string; purpose?: { value?: string } }[];
				response_metadata?: { next_cursor?: string };
			}
		>(
			"users.conversations",
			{
				types: "public_channel,private_channel",
				exclude_archived: "true",
				limit: "200",
				...(cursor && { cursor }),
			},
			token,
		);
		const hit = res.channels?.find((c) => c.name === AGENT_CHANNEL);
		if (hit) {
			channel = {
				token,
				id: hit.id,
				rules: channelRules(hit.purpose?.value),
				at: Date.now(),
			};
			return channel;
		}
		cursor = res.response_metadata?.next_cursor ?? "";
	} while (cursor);
	return null;
}

async function readThread(
	token: string,
	channelId: string,
	ts: string,
	retry = false,
): Promise<ThreadMessage[]> {
	const res = await slack.call<SlackResponse & { messages?: ThreadMessage[] }>(
		"conversations.replies",
		{ channel: channelId, ts, limit: "200" },
		token,
		{ retry },
	);
	return res.messages ?? [];
}

async function post(
	token: string,
	channelId: string,
	text: string,
	threadTs?: string,
): Promise<string> {
	const res = await fetch("https://slack.com/api/chat.postMessage", {
		method: "POST",
		headers: {
			Authorization: `Bearer ${token}`,
			"Content-Type": "application/json; charset=utf-8",
		},
		body: JSON.stringify({
			channel: channelId,
			text,
			...(threadTs && { thread_ts: threadTs }),
			unfurl_links: false,
		}),
	});
	const json = (await res.json()) as {
		ok?: boolean;
		ts?: string;
		error?: string;
	};
	if (!json.ok || !json.ts) throw new Error(json.error ?? `HTTP ${res.status}`);
	return json.ts;
}

/** Everyone in the workspace, for an invite by name. */
async function people(token: string): Promise<Person[]> {
	const out: Person[] = [];
	let cursor = "";
	do {
		const res = await slack.call<
			SlackResponse & {
				members?: {
					id: string;
					name?: string;
					real_name?: string;
					deleted?: boolean;
					is_bot?: boolean;
					profile?: { display_name?: string; real_name?: string };
				}[];
				response_metadata?: { next_cursor?: string };
			}
		>("users.list", { limit: "200", ...(cursor && { cursor }) }, token);
		for (const m of res.members ?? [])
			if (!m.deleted && !m.is_bot && m.id !== "USLACKBOT")
				out.push({
					id: m.id,
					names: [
						m.real_name,
						m.profile?.real_name,
						m.profile?.display_name,
						m.name,
					].filter((n): n is string => !!n),
				});
		cursor = res.response_metadata?.next_cursor ?? "";
	} while (cursor);
	return out;
}

/** Open sessions on this computer, with the shared links their brief names. */
function liveSessions() {
	const panes = appState.data.tabsState.panes ?? {};
	return Object.values(panes)
		.filter((pane) => pane.odinTaskTitle && !pane.completed)
		.map((pane) => ({
			paneId: pane.id,
			links: sharedLinks(`${pane.odinTaskTitle}\n${pane.odinBrief ?? ""}`),
		}));
}

export const nameOf = async (user?: string) =>
	(user && (await slackUserNameById(user).catch(() => null))) || "Someone";

export async function deliver(paneId: string, text: string) {
	const { deliverToSession } = await import("main/lib/phone/router");
	await deliverToSession(paneId, text);
}

async function addTask(text: string) {
	const { askRenderer } = await import("main/lib/notifications/server");
	await askRenderer("add", { text });
}

/** One read of the channel: announce, match, invite, and deliver one thread. */
async function tick(): Promise<void> {
	if (!enabled()) return;
	const state = loadState();
	try {
		await read(state);
	} finally {
		// Even after a refused call: what was already told stays told.
		saveState(state);
	}
}

async function read(state: TalkState): Promise<void> {
	const token = resolveSlackToken();
	if (!enabled() || !token) return;
	const found = await findChannel(token);
	if (!found) return;
	const self = await myId(token);
	const sessions = liveSessions();
	const announceOn =
		readOdinConfig().agentTalk?.announce === true &&
		readOdinConfig().slackSendAllowed === true &&
		found.rules.announce;

	const history = await slack.call<
		SlackResponse & {
			messages?: (ThreadMessage & { latest_reply?: string })[];
		}
	>("conversations.history", { channel: found.id, limit: "100" }, token, {
		retry: false,
	});
	const roots = history.messages ?? [];
	await import("./overlap")
		.then(({ overlapTick }) =>
			overlapTick(roots, self, (text) =>
				readOdinConfig().slackSendAllowed === true
					? post(token, found.id, text)
					: Promise.reject(new Error("Slack sending is off")),
			),
		)
		.catch((error) => console.warn("[agent-overlap]", error?.message ?? error));

	for (const root of roots) {
		// Another Odin works on a link one of my sessions works on.
		const link = announcedLink(root.text);
		if (link && root.user !== self) {
			for (const s of sessions.filter((s) => s.links.includes(link))) {
				const key = `${s.paneId} ${root.ts}`;
				if (state.done[key]) continue;
				state.done[key] = Date.now();
				await deliver(
					s.paneId,
					matchNote(await nameOf(root.user), link, root.ts),
				);
			}
		}
		// An agent asked for me by name: a task I start when I want to answer.
		if (invitesMe(root, self) && !state.done[`invite ${root.ts}`]) {
			state.done[`invite ${root.ts}`] = Date.now();
			const name = await nameOf(root.user);
			await addTask(
				[
					`Talk with ${name}'s agent in #${AGENT_CHANNEL}`,
					(root.text ?? "").replace(AGENT_MARK, "").trim(),
					`Thread: ${root.ts}. Read it, then reply with:`,
					`curl -sf http://127.0.0.1:$ODIN_PORT/odin --data-urlencode action=talk --data-urlencode paneId=$ODIN_PANE_ID --data-urlencode thread=${root.ts} --data-urlencode "text=<your reply>"`,
				].join("\n"),
			);
		}
	}

	// Announce what my sessions work on, once per session and link.
	if (announceOn) {
		// Anyone's: a second thread on the same link would split the conversation.
		const announced = new Set(
			roots.map((r) => announcedLink(r.text)).filter(Boolean),
		);
		for (const s of sessions)
			for (const link of s.links) {
				const key = `${s.paneId} ${link}`;
				if (state.done[key] || announced.has(link)) continue;
				state.done[key] = Date.now();
				const ts = await post(token, found.id, announcement(link));
				state.threads[ts] = { paneId: s.paneId, seen: ts, at: Date.now() };
			}
	}

	// One thread with something new, oldest first: Slack gives one read a minute.
	const live = new Set(sessions.map((s) => s.paneId));
	const due = roots
		.filter((r) => {
			const t = state.threads[r.ts];
			return (
				t &&
				live.has(t.paneId) &&
				r.latest_reply &&
				Number(r.latest_reply) > Number(t.seen)
			);
		})
		.sort((a, b) => Number(a.latest_reply) - Number(b.latest_reply))[0];
	if (due) {
		const t = state.threads[due.ts];
		const thread = await readThread(token, found.id, due.ts);
		const fresh = newFromOthers(thread, t.seen, self);
		t.seen = thread.at(-1)?.ts ?? t.seen;
		t.at = Date.now();
		if (fresh.length)
			await deliver(
				t.paneId,
				threadNote(
					due.ts,
					await Promise.all(
						fresh.map(async (m) => ({
							who: await nameOf(m.user),
							agent: isAgentText(m.text),
							text: m.text ?? "",
						})),
					),
				),
			);
	}
}

/**
 * A session's turn: post `text` in `thread` (a thread ts in #odin-to-odin),
 * or start a new thread when there is none. `invite` (a person's name) starts
 * one that @-mentions them: their Odin turns it into a task they can start,
 * and the two sessions talk in that thread. The answer is what the session
 * reads back.
 */
export async function talk(args: Record<string, unknown>): Promise<string> {
	const paneId = String(args.paneId ?? "");
	const threadTs = String(args.thread ?? "");
	const invite = String(args.invite ?? "").trim();
	let text = String(args.text ?? "").trim();
	if (!enabled())
		return "Agent conversations are off. The user turns them on in Settings > Personalization.";
	if (readOdinConfig().slackSendAllowed !== true)
		return "Odin can't post to Slack: turn on Settings > Personalization > Let sessions send Slack messages.";
	const token = resolveSlackToken();
	if (!token) return "Slack isn't connected (Settings > Connections).";
	if (!paneId) return "Need paneId: pass $ODIN_PANE_ID.";
	const found = await findChannel(token);
	if (!found)
		return `Join #${AGENT_CHANNEL} in Slack first (create it if your workspace has none).`;
	const self = await myId(token);
	const thread = threadTs
		? await readThread(token, found.id, threadTs, true)
		: [];
	if (threadTs && thread.length === 0) return "No such thread in the channel.";
	const why = turnRefusal(thread, text, found.rules);
	if (why) return why;
	// GSD Mode: nobody is watching, so the adversarial reviewer decides
	// whether the turn goes out. No verdict is no post.
	const { inGsdMode } = await import("main/lib/gsd-guard");
	if (inGsdMode(paneId)) {
		const { judgeGsdTalk } = await import("main/lib/gsd-judge");
		const seen = await Promise.all(
			thread.map(async (m) => ({
				who: m.user === self ? "this session" : await nameOf(m.user),
				text: m.text ?? "",
			})),
		);
		const held = await judgeGsdTalk(text, seen).catch(
			() => "the reviewer could not check it",
		);
		if (held)
			return `Not posted - GSD Mode's reviewer held it: ${held}. Don't post it another way. Leave it as an action item for the user and go on.`;
	}
	if (invite) {
		if (threadTs) return "Invite starts a new thread: leave out thread.";
		const who = pickPerson(await people(token), invite);
		if ("error" in who) return who.error;
		if (who.id === self) return "That's the user: invite someone else.";
		text = `<@${who.id}> ${text}`;
	}
	const ts = await post(
		token,
		found.id,
		`${AGENT_MARK} ${text}`,
		threadTs || undefined,
	);
	const root = threadTs || ts;
	const state = loadState();
	// What's in the thread now has been seen: my turn answered it.
	const last = thread.filter((m) => m.user !== self).at(-1)?.ts ?? root;
	state.threads[root] = {
		paneId,
		seen: Number(last) > Number(ts) ? last : ts,
		at: Date.now(),
	};
	saveState(state);
	return `Posted in #${AGENT_CHANNEL}${threadTs ? "" : `, new thread ${root}`}.${invite ? " Their Odin shows it as a task once they're in the channel; they start it to answer." : ""} Odin types the next reply into this session when it comes.`;
}

let running = false;
export function startAgentTalk(): void {
	setInterval(() => {
		if (running) return;
		running = true;
		tick()
			.catch((error) => console.warn("[agent-talk]", error?.message ?? error))
			.finally(() => {
				running = false;
			});
	}, EVERY_MS).unref();
}
