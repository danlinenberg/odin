import { slackReactions } from "@odin/local-db";
import { insertSlackReaction } from "@odin/local-db/insert-slack-reaction";
import { TRPCError } from "@trpc/server";
import { and, eq, isNull, sql } from "drizzle-orm";
import { createClaudeSettingsJson } from "main/lib/agent-setup/agent-wrappers";
import type { SlackPerson } from "main/lib/agent-talk/logic";
import { localDb } from "main/lib/local-db";
import { z } from "zod";
import { publicProcedure, router } from "../..";
import {
	activeProfileId,
	readOdinConfig,
	resolveSlackToken,
	updateOdinConfig,
} from "../odin-config";
import {
	afterDateFor,
	type MentionMatch,
	pickAutoEyesTargets,
} from "./auto-eyes";
import {
	createNameLookup,
	type SentTo,
	type SlackUser,
	sentToBot,
	slackUserName,
} from "./name-lookup";
import {
	buildPermalink,
	channelLabel,
	claimLaunch,
	customEmojiUrls,
	imageLinks,
	isLaunchClaimed,
	LAUNCH_REACTION,
	mentionedUserIds,
	messageBody,
	normalizeReaction,
	onlyImage,
	pickEyedMessages,
	QUEUE_REACTION,
	type ReactionStatus,
	reactionId,
	reactionStatus,
	releaseLaunch,
	replaceMentions,
	reReacted,
	rowsToVerify,
	SAVE_REACTION,
	type SlackAttachment,
	type SlackFile,
	type SlackReactionsListItem,
	slackTextToPlain,
	taskTitle,
	threadParentTs,
	toTitle,
	untilNextQueued,
} from "./reactions";
import {
	createSlackClient,
	isRateLimited,
	type SlackCallOptions,
	type SlackResponse,
} from "./slack-call";

/**
 * Odin's :eyes: queue - the Slack messages I reacted to, straight from Slack.
 *
 * Runs in the main process: renderer fetches to slack.com would be blocked by
 * CORS, and the token never reaches the renderer. Needs a **user** token
 * (`xoxp-…`, scope `reactions:read`) - a bot token only sees the bot's own
 * reactions. Set it in Settings → Connections.
 *
 * Slack is the source of the feed, not of the state: rows persist locally, so
 * un-reacting marks a row instead of losing it, and Done is Odin-only. Nothing
 * is ever written back to Slack.
 */

function slackToken(): string | null {
	return resolveSlackToken();
}

/** The reaction Odin watches for - Settings lives in `~/.config/odin.json`. */
function queueReaction(): string {
	return normalizeReaction(readOdinConfig().slackReaction ?? QUEUE_REACTION);
}

function launchReaction(): string {
	return normalizeReaction(
		readOdinConfig().slackLaunchReaction ?? LAUNCH_REACTION,
	);
}

/**
 * I reacted to this message, and not with a queue reaction. The :eyes: on
 * someone's newest message is me queueing it, which says the opposite of
 * "acknowledged" - counting it dropped rows that were waiting on me.
 */
function ackedByMe(
	reactions: { name?: string; users?: string[] }[] | undefined,
	myUserId: string,
): boolean {
	const queue = new Set([queueReaction(), launchReaction()]);
	return (reactions ?? []).some(
		(r) =>
			!queue.has(normalizeReaction(r.name ?? "")) &&
			(r.users ?? []).includes(myUserId),
	);
}

/**
 * Rows whose message carried my launch reaction on the last sync.
 */
const launchRequested = new Set<string>();

const slack = createSlackClient({
	fetch: (url, init) => fetch(url, init),
	sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});

function slackApi<T extends SlackResponse>(
	method: string,
	params: Record<string, string>,
	token: string,
	options?: SlackCallOptions,
): Promise<T> {
	return slack.call<T>(method, params, token, options);
}

/**
 * A read the sweep repeats across rows - the same channel's info, the same
 * thread parent, the same last-read message - asked once per few minutes.
 * Failures aren't kept, so a refused call is asked again next time.
 */
const slackReads = new Map<string, { at: number; value: Promise<unknown> }>();
function slackRead<T extends SlackResponse>(
	method: string,
	params: Record<string, string>,
	token: string,
): Promise<T> {
	const key = `${method}?${new URLSearchParams(params)}`;
	const hit = slackReads.get(key);
	if (hit && Date.now() - hit.at < 5 * 60_000) return hit.value as Promise<T>;
	const value = slackApi<T>(method, params, token);
	slackReads.set(key, { at: Date.now(), value });
	value.catch(() => slackReads.delete(key));
	return value;
}

interface SlackMember {
	deleted?: boolean;
	is_bot?: boolean;
	is_app_user?: boolean;
	id?: string;
	name?: string;
	real_name?: string;
	profile?: { display_name?: string; real_name?: string; image_72?: string };
}

interface Workspace {
	people: SlackPerson[];
	bots: SlackPerson[];
}

/** `users.list`, page by page. Kept an hour: people join a team rarely. */
let peopleCache: {
	at: number;
	token: string;
	value: Promise<Workspace>;
} | null = null;
function workspaceMembers(token: string): Promise<Workspace> {
	if (peopleCache?.token === token && Date.now() - peopleCache.at < 60 * 60_000)
		return peopleCache.value;
	const value = (async () => {
		const people: SlackPerson[] = [];
		const bots: SlackPerson[] = [];
		let cursor = "";
		do {
			const res = await slackApi<
				SlackResponse & {
					members?: SlackMember[];
					response_metadata?: { next_cursor?: string };
				}
			>("users.list", { limit: "200", ...(cursor ? { cursor } : {}) }, token);
			for (const m of res.members ?? []) {
				if (m.deleted) continue;
				const bot = m.is_bot || m.is_app_user || m.id === "USLACKBOT";
				const name =
					m.real_name ||
					m.profile?.real_name ||
					m.profile?.display_name ||
					m.name;
				if (m.id && name)
					(bot ? bots : people).push({
						id: m.id,
						name,
						names: [name, m.profile?.display_name, m.name].filter(
							(n): n is string => !!n,
						),
						photo: m.profile?.image_72,
					});
			}
			cursor = res.response_metadata?.next_cursor ?? "";
		} while (cursor);
		return { people, bots };
	})();
	peopleCache = { at: Date.now(), token, value };
	value.catch(() => {
		peopleCache = null;
	});
	return value;
}

/** Everyone in the workspace but bots; nobody with Slack not connected. */
export async function slackPeople(): Promise<SlackPerson[]> {
	const token = slackToken();
	return token ? (await workspaceMembers(token)).people : [];
}

/**
 * Who is on the other end of a linked Slack message: its author, or when I
 * wrote it in a DM, the person I wrote to. A user id.
 */
export async function slackLinkUser(url: string): Promise<string | null> {
	const token = slackToken();
	const match = /\/archives\/([\w-]+)\/p(\d{10})(\d{6})/.exec(url);
	if (!token || !match) return null;
	const [, channel, secs, micros] = match;
	const me = (await getIdentity(token)).userId;
	// A DM has one other person, whoever wrote the message.
	if (channel.startsWith("D")) {
		const res = await slackRead<
			SlackResponse & { channel?: { user?: string } }
		>("conversations.info", { channel }, token);
		if (res.channel?.user) return res.channel.user;
	}
	const res = await slackRead<SlackResponse & { message?: { user?: string } }>(
		"reactions.get",
		{ channel, timestamp: `${secs}.${micros}`, full: "true" },
		token,
	);
	const author = res.message?.user;
	return author && author !== me ? author : null;
}

/**
 * The workspace a task's names are read against (main/lib/task-person.ts).
 * A refused read is not asked again for five minutes: every task row asks.
 */
let teamFailed: { at: number; token: string } | null = null;
export async function slackTeam(): Promise<{
	people: SlackPerson[];
	bots: SlackPerson[];
	me: string | null;
	workspace: string;
}> {
	const token = slackToken();
	const none = { people: [], bots: [], me: null, workspace: "" };
	if (
		!token ||
		(teamFailed?.token === token && Date.now() - teamFailed.at < 5 * 60_000)
	)
		return none;
	try {
		const [members, identity] = await Promise.all([
			workspaceMembers(token),
			getIdentity(token),
		]);
		return { ...members, me: identity.userId, workspace: identity.team };
	} catch {
		teamFailed = { at: Date.now(), token };
		return none;
	}
}

interface Identity {
	userId: string;
	user: string;
	team: string;
	teamUrl: string;
}

// Per-token caches. Cleared when the token changes; a restart clears the rest.
let identityCache: { token: string; identity: Identity } | null = null;
const channelNames = createNameLookup();
const userNames = createNameLookup();
const botUsers = createNameLookup();

export function clearSlackCaches(): void {
	identityCache = null;
	channelNames.clear();
	userNames.clear();
	botUsers.clear();
}

/**
 * Drop this profile's queue. Signing out of Slack should take the messages
 * that came from it with it - the rows live here, not in Slack, so nothing
 * else would ever remove them. Rows already started or Done stay: they're off
 * the queue anyway, and a reconnect (re-granting scopes is one) re-syncs the
 * :eyes:'d messages - without their marks they'd all come back as new.
 */
export function clearSlackQueue(): void {
	localDb
		.delete(slackReactions)
		.where(
			and(
				eq(slackReactions.profileId, activeProfileId()),
				isNull(slackReactions.startedAt),
				isNull(slackReactions.doneAt),
			),
		)
		.run();
}

async function getIdentity(token: string): Promise<Identity> {
	if (identityCache?.token === token) return identityCache.identity;
	const res = await slackApi<
		SlackResponse & {
			user_id?: string;
			user?: string;
			team?: string;
			url?: string;
		}
	>("auth.test", {}, token);
	if (!res.user_id) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Slack auth.test returned no user - is this a user token?",
		});
	}
	const identity: Identity = {
		userId: res.user_id,
		user: res.user ?? res.user_id,
		team: res.team ?? "",
		teamUrl: res.url ?? "",
	};
	identityCache = { token, identity };
	return identity;
}

/** Best-effort lookups: a missing name is cosmetic, never a sync failure. */
function lookupChannelName(
	channelId: string,
	token: string,
): Promise<string | null> {
	return channelNames.get(channelId, async () => {
		const res = await slackApi<SlackResponse & { channel?: { name?: string } }>(
			"conversations.info",
			{ channel: channelId },
			token,
		);
		return res.channel?.name ?? null;
	});
}

async function lookupUserName(
	userId: string | null,
	token: string,
): Promise<string | null> {
	if (!userId) return null;
	return userNames.get(userId, async () => {
		const res = await slackApi<SlackResponse & { user?: SlackUser }>(
			"users.info",
			{ user: userId },
			token,
		);
		return slackUserName(res.user);
	});
}

/** A Slack user's name by id, cached; null with Slack not connected. */
export function slackUserNameById(userId: string): Promise<string | null> {
	const token = slackToken();
	return token ? lookupUserName(userId, token) : Promise.resolve(null);
}

/** Is this user a bot (an app's bot user, or Slackbot)? Cached; unknown counts as a person. */
async function isBotUser(userId: string, token: string): Promise<boolean> {
	if (userId === "USLACKBOT") return true;
	const bot = await botUsers.get(userId, async () => {
		const res = await slackApi<SlackResponse & { user?: { is_bot?: boolean } }>(
			"users.info",
			{ user: userId },
			token,
		);
		return res.user?.is_bot ? "bot" : null;
	});
	return bot !== null;
}

/**
 * Mentions read as names, not ids: raw `<@U123>` markup is flattened first so
 * no brackets are left around the name. Lookups are cached, so re-syncs are free.
 */
async function resolveMentions(raw: string, token: string): Promise<string> {
	const text = slackTextToPlain(raw);
	const ids = mentionedUserIds(text);
	if (ids.length === 0) return text;
	const names = new Map<string, string>();
	await Promise.all(
		ids.map(async (id) => {
			const name = await lookupUserName(id, token);
			if (name) names.set(id, name);
		}),
	);
	return replaceMentions(text, names);
}

/**
 * Slack markup as a person reads it: `<!here>` is @here, `<@U123>` the
 * person's name when Slack is connected (else @U123), a link its label.
 */
export async function slackReadable(raw: string): Promise<string> {
	const token = slackToken();
	if (!token) return slackTextToPlain(raw);
	// A bare <#C123> carries no label: its name, before it flattens to #C123.
	const channels = new Map<string, string>();
	await Promise.all(
		Array.from(raw.matchAll(/<#([CG][A-Z0-9]+)>/g), async ([, id]) => {
			const name = await lookupChannelName(id, token);
			if (name) channels.set(id, name);
		}),
	);
	const labelled = raw.replace(/<#([CG][A-Z0-9]+)>/g, (whole, id: string) =>
		channels.has(id) ? `<#${id}|${channels.get(id)}>` : whole,
	);
	return resolveMentions(labelled, token);
}

/**
 * Pull the current queue reactions into the local table.
 *
 *
 * That page finds new rows. It cannot retire old ones - Slack orders it by
 * when I reacted, so falling off the end says nothing about the message - so
 * retirement is a separate, per-row question at the bottom.
 */
async function syncReactions(token: string, reaction: string): Promise<void> {
	// Every read and write below is fenced to the profile whose token this is.
	// Another profile's rows are not just hidden but untouched - the sweep at
	// the end retires rows Slack stopped reporting, and an unfenced sweep would
	// mark the whole of the other workspace's queue unreacted on every switch.
	const profileId = activeProfileId();
	const me = await getIdentity(token);
	// full=true is load-bearing: without it Slack truncates each reaction's
	// `users` array, and the "is this MY reaction?" check would miss.
	const res = await slackApi<
		SlackResponse & { items?: SlackReactionsListItem[] }
	>("reactions.list", { user: me.userId, limit: "100", full: "true" }, token);
	const items = res.items ?? [];
	const launch = launchReaction();
	const eyed = pickEyedMessages(items, me.userId, reaction, launch);
	const now = Date.now();
	// The first sync ever only records what was already there: reacting before
	// this feature existed wasn't asking for a session. After that, a message
	// launches whenever it was posted - reacting to an old alert is the point.
	const flagged = eyed.filter((m) => m.launch).map((m) => m.id);
	const config = readOdinConfig();
	if (config.slackLaunchSince === undefined) {
		updateOdinConfig({ slackLaunchSince: now, slackLaunchBaseline: flagged });
	} else {
		const baseline = new Set(config.slackLaunchBaseline ?? []);
		for (const id of flagged) if (!baseline.has(id)) launchRequested.add(id);
	}

	const existing = new Map(
		localDb
			.select()
			.from(slackReactions)
			.where(eq(slackReactions.profileId, profileId))
			.all()
			.map((row) => [row.id, row]),
	);

	// Every sync stamps the rows it sees, so the newest stamp is the last sync.
	const lastSyncAt = Math.max(
		0,
		...[...existing.values()].map((row) => row.lastSeenAt),
	);
	const pageIndex = new Map(
		items.map((item, i) => [
			reactionId(item.channel ?? "", item.message?.ts ?? ""),
			i,
		]),
	);

	for (const message of eyed) {
		const text = await resolveMentions(message.text, token);
		const row = existing.get(message.id);
		if (row) {
			// Re-reacting after un-reacting puts the row back in the queue, and
			// out of Done or In progress when the reaction is a fresh one.
			const back = reReacted(
				row,
				lastSyncAt,
				pageIndex.get(message.id) ?? items.length,
			);
			if (back) releaseLaunch(message.id);
			localDb
				.update(slackReactions)
				.set({
					lastSeenAt: now,
					unreactedAt: null,
					text,
					...(back && { doneAt: null, startedAt: null }),
				})
				.where(
					and(
						eq(slackReactions.profileId, profileId),
						eq(slackReactions.id, message.id),
					),
				)
				.run();
			continue;
		}
		const [channelName, authorName] = await Promise.all([
			lookupChannelName(message.channelId, token),
			lookupUserName(message.authorId, token),
		]);
		insertSlackReaction(localDb, {
			id: message.id,
			profileId,
			channelId: message.channelId,
			channelName,
			messageTs: message.messageTs,
			authorId: message.authorId,
			authorName,
			text,
			permalink:
				message.permalink ??
				(me.teamUrl
					? buildPermalink({
							teamUrl: me.teamUrl,
							channelId: message.channelId,
							messageTs: message.messageTs,
							threadTs: message.threadTs,
						})
					: null),
			firstSeenAt: now,
			lastSeenAt: now,
		});
	}

	// Retiring a row takes asking about that row. Absence from the page above
	// means nothing - see `rowsToVerify` - and this stamp is what the Review
	// screen turns into a DROP, so it is only ever set off an answer.
	const stillEyed = new Set(eyed.map((message) => message.id));
	for (const row of rowsToVerify(
		[...existing.values()],
		stillEyed,
		VERIFY_PER_SYNC,
	)) {
		const check = await reactionStillOn(
			row,
			me.userId,
			[reaction, launch],
			token,
		);
		// The queue shows only once this returns, so a rate limit ends the
		// checks for now: the next sync carries on from the same row.
		if (check === "ratelimited") break;
		// Couldn't ask - a deleted message, a channel I left.
		// Leave the row exactly as it was rather than guessing at it.
		if (check === null) continue;
		const { on, body } = check;
		// A row stored with no text - a screenshot saved before images were
		// read - takes the message as Slack has it now.
		const text =
			!row.text.trim() && body
				? await resolveMentions(slackTextToPlain(body), token)
				: undefined;
		localDb
			.update(slackReactions)
			.set({
				lastSeenAt: now,
				...(text && { text }),
				// Already-retired rows keep the time they went, so re-checking one
				// doesn't keep moving when it happened.
				unreactedAt: on ? null : (row.unreactedAt ?? now),
			})
			.where(
				and(
					eq(slackReactions.profileId, profileId),
					eq(slackReactions.id, row.id),
				),
			)
			.run();
	}
}

/**
 * Auto-eyes @-mentions - add the Queue emoji to any new message that mentions
 * me, so it lands in the queue and the sender sees I've seen it. Off by
 * default; needs `reactions:write` on the token.
 *
 * Idempotent through Slack: `reactions.add` with the Queue emoji already on
 * the message answers `already_reacted`, which is caught and ignored. The
 * stored `slackAutoEyesLastTs` cursor keeps the common case to one search
 * call and no writes.
 */
async function syncAutoEyesMentions(token: string): Promise<void> {
	const config = readOdinConfig();
	if (config.slackAutoEyesMentions !== true) return;

	const now = Date.now();
	const baseline = config.slackAutoEyesSince ?? now;
	if (config.slackAutoEyesSince === undefined) {
		updateOdinConfig({ slackAutoEyesSince: baseline });
	}

	const me = await getIdentity(token);
	const reaction = queueReaction();
	let result: SlackResponse & {
		messages?: { matches?: MentionMatch[] };
	};
	try {
		result = await slackApi(
			"search.messages",
			{
				query: `<@${me.userId}> after:${afterDateFor(baseline)}`,
				sort: "timestamp",
				sort_dir: "desc",
				count: "100",
			},
			token,
			// The queue waits on this; the next sync searches again.
			{ retry: false },
		);
	} catch (error) {
		// A token without `reactions:write` can still read: a search that works
		// but a write that doesn't is on the user to Reconnect (the Connections
		// row already says so). A search that fails is a real problem - let it
		// bubble to the Reactions query, which shows it on the feed.
		if (String(error).includes("missing_scope")) return;
		throw error;
	}

	const { toReact, newestTs } = pickAutoEyesTargets({
		matches: result.messages?.matches ?? [],
		myUserId: me.userId,
		baselineMs: baseline,
		lastHandledTs: config.slackAutoEyesLastTs ?? "0",
	});

	for (const target of toReact) {
		try {
			await slackApi(
				"reactions.add",
				{
					channel: target.channelId,
					timestamp: target.messageTs,
					name: reaction,
				},
				token,
			);
		} catch (error) {
			const msg = String(error);
			// `already_reacted` is the happy path on a re-run; `missing_scope`
			// means the token is behind the setting (user hasn't reconnected yet);
			// `no_permission` is a channel I can't react in. Keep going.
			if (
				msg.includes("already_reacted") ||
				msg.includes("missing_scope") ||
				msg.includes("no_permission")
			)
				continue;
			console.error("[auto-eyes] reactions.add failed", msg);
		}
	}

	if (newestTs && newestTs !== (config.slackAutoEyesLastTs ?? "0")) {
		updateOdinConfig({ slackAutoEyesLastTs: newestTs });
	}
}

/** How many missing rows one sync asks Slack about. `reactions.get` is tier 3
 * (~50/min) and the queue polls every 2 minutes, so this is nowhere near it. */
const VERIFY_PER_SYNC = 8;

/** How many pages of 100 reactions Library reads for :bookmark:s. */
const BOOKMARK_PAGES = 3;

/**
 * What happened in the conversation itself after a queued message.
 *
 * Not every answer is a threaded reply. A DM gets answered in the DM, and the
 * thread rungs above see none of it - which is how a message answered nine
 * days later reads as "nobody has replied, and nothing has moved in 22 days".
 *
 * Read from `conversations.info`, under the `*:read` scopes the queue already
 * has. `last_read` is my read cursor, so it is a *lower bound* on the newest
 * message here - it can lag the conversation, never lead it. That direction is
 * the safe one: it can only make a row look more alive than the thread alone
 * did, never less.
 *
 * `isDirect` decides what the caller may do with it. In a DM my speaking last
 * is the conversation being over; in #rnd it is me saying something unrelated
 * an hour later, and clearing a queued question on that would be exactly the
 * mistake the thread rung just stopped making.
 */
async function conversationAfter(
	channel: string,
	messageTs: string,
	myUserId: string,
	token: string,
): Promise<{
	channelLastTs: string | null;
	channelLastByMe: boolean;
	channelLastAckedByMe: boolean;
	channelLastText: string | null;
	isDirect: boolean;
}> {
	const quiet = {
		channelLastTs: null,
		channelLastByMe: false,
		channelLastAckedByMe: false,
		channelLastText: null,
		isDirect: false,
	};
	try {
		const info = await slackRead<
			SlackResponse & {
				channel?: { last_read?: string; is_im?: boolean; is_mpim?: boolean };
			}
		>("conversations.info", { channel }, token);
		const isDirect = Boolean(info.channel?.is_im || info.channel?.is_mpim);
		const last = info.channel?.last_read ?? null;
		// Nothing after the message itself: no later author to go and read.
		if (!last || Number(last) <= Number(messageTs))
			return { ...quiet, isDirect };
		const author = await slackRead<
			SlackResponse & {
				message?: {
					user?: string;
					text?: string;
					reactions?: { name?: string; users?: string[] }[];
				};
			}
		>("reactions.get", { channel, timestamp: last, full: "true" }, token);
		return {
			channelLastTs: last,
			channelLastByMe: author.message?.user === myUserId,
			// Same call, already paid for: did I react to that newest message?
			channelLastAckedByMe: ackedByMe(author.message?.reactions, myUserId),
			channelLastText: author.message?.text ?? null,
			isDirect,
		};
	} catch {
		return quiet;
	}
}

/**
 * Is either queue reaction still on this one message?
 *
 * null is "Slack wouldn't say", which must never read as "the reaction is
 * gone": the row a stamp retires is the row a DROP on the Review screen
 * deletes.
 */
async function reactionStillOn(
	row: { channelId: string; messageTs: string },
	myUserId: string,
	reactions: string[],
	token: string,
): Promise<{ on: boolean; body: string } | "ratelimited" | null> {
	try {
		const res = await slackApi<
			SlackResponse & {
				message?: {
					text?: string;
					attachments?: SlackAttachment[];
					files?: SlackFile[];
					reactions?: { name?: string; users?: string[] }[];
				};
			}
		>(
			"reactions.get",
			{ channel: row.channelId, timestamp: row.messageTs, full: "true" },
			token,
			{ retry: false },
		);
		return {
			on: (res.message?.reactions ?? []).some(
				(r) =>
					reactions.includes(r.name ?? "") &&
					(r.users ?? []).includes(myUserId),
			),
			body: messageBody(res.message ?? {}),
		};
	} catch (error) {
		return isRateLimited(error) ? "ratelimited" : null;
	}
}

/**
 * The thread under one queued message, for the backlog sweep: how many replies
 * it has, and - the question that decides it - whether the last word is mine.
 *
 * Being somewhere in `reply_users` is not the same as having answered. A
 * thread where I said something in week one and they asked me a question in
 * week three is a thread waiting on me, and reading "I replied" off the list
 * clears exactly the rows that still need doing.
 *
 * Read from `reactions.get`, not `conversations.replies`. Reading the thread
 * itself needs `channels:history` and its three siblings - read access to
 * every message in every channel I'm in - for two facts Slack already puts on
 * the parent message: `reply_count` and `reply_users`. The queue's own
 * `reactions:read` is enough. Asking for history scopes to learn a reply count
 * would be the broadest permission in the app bought for the least.
 *
 * Read-only and best-effort: anything Slack won't answer comes back null and
 * reads as "couldn't check" on the Review screen, never as a reason to clear
 * the row.
 *
 * `fresh` skips the few-minute read cache, for "Ping me on replies": a reply
 * read through it arrives up to five minutes late.
 */
export async function slackThreadReplies(
	id: string,
	{ fresh = false } = {},
): Promise<{
	replies: number;
	/** The newest reply is mine - nobody is waiting on me here. */
	lastReplyByMe: boolean;
	/** I said something in this thread, at some point. */
	iReplied: boolean;
	/** True when `reply_users` is the whole list, so "not mine" means it. */
	repliersComplete: boolean;
	/** Slack ts of the newest reply - the freshest thing that happened here. */
	lastReplyTs: string | null;
	/** Newest thing seen in the conversation itself, reply or not. */
	channelLastTs: string | null;
	/** That newest thing is mine - I said something here after this message. */
	channelLastByMe: boolean;
	/** I reacted to that newest thing - their last word, acknowledged. */
	channelLastAckedByMe: boolean;
	/** What that newest thing said. */
	channelLastText: string | null;
	/** What the newest reply said, when the thread has one after the ask. */
	lastReplyText?: string | null;
	/** Who wrote the newest reply is someone other than me, and I reacted to it. */
	lastReplyAckedByMe?: boolean;
	/** A DM or group DM, where "I spoke last" is about this and nothing else. */
	isDirect: boolean;
	/**
	 * Someone else the message tagged alongside me, when theirs is the newest
	 * reply and it came after the ask - "@Ian @Dan can you help" that Ian
	 * answered. Their name, or null.
	 */
	answeredBy: string | null;
} | null> {
	const token = slackToken();
	if (!token) return null;
	const [channel, ts] = id.split(":");
	if (!channel || !ts) return null;
	type ThreadMessage = {
		ts?: string;
		thread_ts?: string;
		reply_count?: number;
		reply_users?: string[];
		reply_users_count?: number;
		latest_reply?: string;
		user?: string;
		text?: string;
		reactions?: { name?: string; users?: string[] }[];
	};
	const get = (timestamp: string) =>
		(fresh ? slackApi : slackRead)<SlackResponse & { message?: ThreadMessage }>(
			"reactions.get",
			{ channel, timestamp, full: "true" },
			token,
		);
	try {
		const me = await getIdentity(token);
		const res = await get(ts);
		// The row usually points at a reply - you react to the message that needs
		// answering, not to whatever opened the thread - and the thread's facts
		// are on the parent. A failed parent lookup throws to the catch and reads
		// as "couldn't check", which is the honest answer: without it we would be
		// calling a 37-message thread empty.
		const parent = threadParentTs(res.message ?? {});
		const message = (parent ? (await get(parent)).message : res.message) ?? {};
		const repliers = message.reply_users ?? [];
		const iReplied = repliers.includes(me.userId);
		const latest = message.latest_reply ?? null;
		const after = await conversationAfter(channel, ts, me.userId, token);
		// The others the ask was put to. Only a reply newer than the ask can be
		// an answer to it.
		const coAsked = mentionedUserIds(res.message?.text ?? "").filter(
			(user) => user !== me.userId,
		);
		const answerable = latest !== null && Number(latest) > Number(ts);
		// The newest reply after the ask: who wrote it and what it said decide
		// whether anyone is still waiting on me.
		const newest = latest && answerable ? (await get(latest)).message : null;
		const lastBy = newest?.user ?? null;
		return {
			replies: message.reply_count ?? 0,
			iReplied,
			...after,
			lastReplyByMe: iReplied && lastBy === me.userId,
			answeredBy:
				answerable && lastBy && coAsked.includes(lastBy)
					? ((await lookupUserName(lastBy, token)) ?? "someone tagged with you")
					: null,
			// Slack caps `reply_users` at five. Past that my absence from the list
			// isn't evidence I stayed out of the thread, and the sweep must not
			// read it as one.
			repliersComplete: repliers.length >= (message.reply_users_count ?? 0),
			lastReplyTs: latest,
			lastReplyText: newest?.text ?? null,
			lastReplyAckedByMe: Boolean(
				lastBy &&
					lastBy !== me.userId &&
					ackedByMe(newest?.reactions, me.userId),
			),
		};
	} catch {
		return null;
	}
}

/**
 * A watched thread as "Ping me on replies" shows it: its link, for when the
 * session it was set on is gone, and the reply with names for mentions.
 */
export async function slackWatchedThread(
	id: string,
	text: string | null,
): Promise<{ url: string | null; text: string | null }> {
	const token = slackToken();
	const [channelId = "", messageTs = ""] = id.split(":");
	if (!token) return { url: null, text };
	const me = await getIdentity(token).catch(() => null);
	return {
		url: me?.teamUrl
			? buildPermalink({
					teamUrl: me.teamUrl,
					channelId,
					messageTs,
					threadTs: null,
				})
			: null,
		text: text && (await resolveMentions(text, token)),
	};
}

/**
 * The newest message after `ts` in a DM or group DM, for "Ping me": there an
 * answer usually comes inline, not in a thread. Null in a channel, where
 * whatever comes next is unrelated chatter, and when Slack won't say. Reads
 * history, not my read cursor: the reply worth a ping is the one I haven't
 * read yet.
 */
export async function slackInlineAfter(id: string): Promise<{
	ts: string;
	byMe: boolean;
	text: string | null;
	url: string | null;
} | null> {
	const token = slackToken();
	const [channel = "", ts = ""] = id.split(":");
	if (!token || !channel || !ts) return null;
	try {
		const info = await slackRead<
			SlackResponse & { channel?: { is_im?: boolean; is_mpim?: boolean } }
		>("conversations.info", { channel }, token);
		if (!info.channel?.is_im && !info.channel?.is_mpim) return null;
		// Slack allows this method once a minute, and the watch is back in a
		// minute anyway: a refusal is "nothing new this time", not a wait.
		const history = await slackApi<
			SlackResponse & {
				messages?: { ts?: string; user?: string; text?: string }[];
			}
		>("conversations.history", { channel, oldest: ts, limit: "1" }, token, {
			retry: false,
		});
		const newest = history.messages?.[0];
		if (!newest?.ts) return null;
		const me = await getIdentity(token);
		return {
			ts: newest.ts,
			byMe: newest.user === me.userId,
			text: newest.text ? await resolveMentions(newest.text, token) : null,
			url: me.teamUrl
				? buildPermalink({
						teamUrl: me.teamUrl,
						channelId: channel,
						messageTs: newest.ts,
						threadTs: null,
					})
				: null,
		};
	} catch {
		return null;
	}
}

interface ConversationMessage {
	ts?: string;
	thread_ts?: string;
	user?: string;
	username?: string;
	text?: string;
	attachments?: SlackAttachment[];
	files?: SlackFile[];
	reactions?: { name?: string; users?: string[] }[];
}

/**
 * The messages around a queued one, oldest first: the thread it sits in, and
 * in a DM or group DM whatever was said inline after it - most DM answers never
 * touch a thread. A long one keeps its first message and its newest 15.
 *
 * `before` also reads the few messages above one that is in no thread, where
 * "can you look at this?" gets its "this".
 */
async function readConversation(
	id: string,
	token: string,
	{ before = false } = {},
): Promise<{
	shown: ConversationMessage[];
	/** How many are left out, by this cap or by Slack's own. */
	skipped: number;
	me: string;
	/** The other person, in a DM. */
	dmWith: string | undefined;
} | null> {
	const [channel, ts] = id.split(":");
	if (!channel || !ts) return null;
	type Messages = SlackResponse & { messages?: ConversationMessage[] };
	const me = await getIdentity(token);
	const queued = await slackRead<
		SlackResponse & { message?: ConversationMessage }
	>("reactions.get", { channel, timestamp: ts, full: "true" }, token).catch(
		// Refused in a group DM, whose messages the calls below still read.
		() => null,
	);
	const parent = threadParentTs(queued?.message ?? {}) ?? ts;
	const thread = await slackApi<Messages>(
		"conversations.replies",
		{ channel, ts: parent, limit: "200" },
		token,
	);
	const info = await slackRead<
		SlackResponse & {
			channel?: { is_im?: boolean; is_mpim?: boolean; user?: string };
		}
	>("conversations.info", { channel }, token);
	const inline =
		info.channel?.is_im || info.channel?.is_mpim
			? untilNextQueued(
					(
						await slackApi<Messages>(
							"conversations.history",
							{ channel, oldest: ts, inclusive: "true", limit: "30" },
							token,
						)
					).messages ?? [],
					ts,
					me.userId,
					new Set([queueReaction(), launchReaction()]),
				)
			: [];
	// Good to have, so a refusal is not waited out.
	const above =
		before && parent === ts && (thread.messages ?? []).length <= 1
			? await slackApi<Messages>(
					"conversations.history",
					{ channel, latest: ts, limit: "5" },
					token,
					{ retry: false },
				).then(
					(res) => res.messages ?? [],
					() => [],
				)
			: [];
	const byTs = new Map<string, ConversationMessage>();
	for (const message of [...above, ...(thread.messages ?? []), ...inline])
		if (message.ts) byTs.set(message.ts, message);
	// Slack hands an app outside its Marketplace the thread's first 15
	// messages and no more. The newest reply is what decides it, so when
	// it's past the cut, ask for it alone - reactions.get isn't held back.
	const head = (thread.messages ?? [])[0] as
		| (ConversationMessage & { latest_reply?: string; reply_count?: number })
		| undefined;
	if (head?.latest_reply && !byTs.has(head.latest_reply)) {
		const newest = await slackRead<
			SlackResponse & { message?: ConversationMessage }
		>(
			"reactions.get",
			{ channel, timestamp: head.latest_reply, full: "true" },
			token,
		);
		if (newest.message?.ts) byTs.set(newest.message.ts, newest.message);
	}
	const all = [...byTs.values()].sort((a, b) => Number(a.ts) - Number(b.ts));
	const shown = all.length > 16 ? [all[0], ...all.slice(-15)] : all;
	const inThread = (thread.messages ?? []).length;
	const cut = (head?.reply_count ?? 0) + 1 - Math.max(inThread, 1);
	return {
		shown,
		// The newest reply was read on its own when Slack cut the thread.
		skipped: all.length - shown.length + Math.max(0, cut - 1),
		me: me.userId,
		dmWith: info.channel?.is_im ? info.channel.user : undefined,
	};
}

/**
 * That conversation for a person to read on the task, or null when Slack won't
 * say: no `*:history` scope, or a rate limit that outlasted the retries.
 */
async function slackMessagesAround(id: string): Promise<{
	skipped: number;
	messages: {
		ts: string;
		who: string;
		/** I wrote it. */
		me: boolean;
		/** The message the task was made from. */
		queued: boolean;
		text: string;
		files: string[];
		/** Its images, as links the app can draw (main/index.ts). */
		images: string[];
	}[];
} | null> {
	const token = slackToken();
	if (!token) return null;
	try {
		const read = await readConversation(id, token, { before: true });
		if (!read) return null;
		const messages = await Promise.all(
			read.shown.map(async (message) => ({
				ts: message.ts ?? "",
				who:
					(await lookupUserName(message.user ?? null, token)) ??
					message.username ??
					"Someone",
				me: message.user === read.me,
				queued: message.ts === id.split(":")[1],
				// A file is listed by name, so its bare link says nothing more.
				text: (
					await resolveMentions(
						messageBody({ ...message, files: undefined }),
						token,
					)
				).slice(0, 4000),
				files: (message.files ?? []).map((file) => file.name ?? "File"),
				images: imageLinks(message.files).map(
					(link) => `odin-attachment://slack/${encodeURIComponent(link)}`,
				),
			})),
		);
		return { skipped: read.skipped, messages };
	} catch {
		return null;
	}
}

/**
 * The conversation around a queued message, as plain lines a model can read
 * (see readConversation). "ME" is me; the queued message is marked.
 *
 * Needs the `*:history` scopes. Without them, or when Slack won't say, null -
 * and the sweep keeps its rule verdict.
 */
export async function slackConversation(
	id: string,
	chars = 300,
): Promise<string | null> {
	const token = slackToken();
	if (!token) return null;
	try {
		const read = await readConversation(id, token);
		if (!read) return null;
		const { shown, skipped, me, dmWith } = read;
		const lines: string[] = [];
		// My lines that teach the voice guide: not the ones written to a bot.
		const voiceLines: string[] = [];
		for (const message of shown) {
			const who =
				message.user === me
					? "ME"
					: ((await lookupUserName(message.user ?? null, token)) ??
						message.username ??
						"someone");
			const text = await resolveMentions(message.text ?? "", token);
			const said = text.replace(/\s+/g, " ").slice(0, chars);
			const mark = message.ts === id.split(":")[1] ? " [QUEUED]" : "";
			lines.push(`${who}${mark}: ${said}`);
			if (
				who === "ME" &&
				!(await sentToBot(
					{ text: message.text, channel: { user: dmWith } },
					(id) => isBotUser(id, token),
				))
			)
				// The voice keeps my line breaks: a flattened message reads as one run-on block.
				voiceLines.push(keepLineBreaks(text));
			// A session downloads these through Odin; it holds no Slack token.
			for (const file of message.files ?? [])
				if (file.url_private)
					lines.push(
						`  [file ${file.name ?? ""}] curl -sfG "http://127.0.0.1:$ODIN_PORT/file" --data-urlencode "url=${file.url_private}" -o <path>`,
					);
		}
		if (skipped > 0) lines.splice(1, 0, `(… ${skipped} earlier messages)`);
		const text = lines.join("\n");
		// My own lines in it teach drafts how I write - see voice-profile.
		void import("main/lib/voice-profile").then(({ noteMyMessages }) =>
			noteMyMessages(voiceLines),
		);
		return text;
	} catch {
		return null;
	}
}

/**
 * A message as I laid it out: spaces collapsed inside each line, line breaks
 * kept (at most one blank line). The voice guide learns from these, and
 * flattening them taught it that I never break lines.
 */
export const keepLineBreaks = (text: string): string =>
	text
		.split("\n")
		.map((line) => line.replace(/\s+/g, " ").trim())
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();

/**
 * My most recent sent messages, newest first, for training the voice guide.
 * Slack search, not history: history is held to a call a minute, search
 * returns a hundred of mine per call. Needs `search:read`; a token from
 * before it was asked for gets a "reconnect Slack" error. Messages to a bot
 * (a mention of one, or a DM with one) come back apart, in `toBots`, so the
 * guide can drop the ones it kept before.
 */
export async function slackMySentMessages(
	limit = 300,
): Promise<{ lines: string[]; toBots: string[] }> {
	const token = slackToken();
	if (!token) throw new Error("Connect Slack in Settings > Connections first.");
	const me = await getIdentity(token);
	type Match = {
		text?: string;
		subtype?: string;
		permalink?: string;
		channel?: {
			name?: string;
			user?: string;
			is_im?: boolean;
			is_mpim?: boolean;
		};
	};
	// Where it went shapes how I write it: voice-profile reads the tag.
	const placeOf = (match: Match) => {
		const where = match.channel?.is_im
			? "dm"
			: match.channel?.is_mpim
				? "group dm"
				: `#${match.channel?.name ?? "channel"}`;
		return `[${where}${match.permalink?.includes("thread_ts=") ? " thread" : ""}] `;
	};
	const out: string[] = [];
	const toBots: string[] = [];
	for (let page = 1; out.length < limit && page <= 5; page++) {
		let result: SlackResponse & {
			messages?: { matches?: Match[]; paging?: { pages?: number } };
		};
		try {
			result = await slackApi(
				"search.messages",
				{
					query: `from:<@${me.userId}>`,
					sort: "timestamp",
					sort_dir: "desc",
					count: "100",
					page: String(page),
				},
				token,
			);
		} catch (error) {
			if (String(error).includes("missing_scope"))
				throw new Error(
					"Reconnect Slack in Settings > Connections so Odin can read your sent messages.",
				);
			throw error;
		}
		for (const match of result.messages?.matches ?? [])
			if (match.text && !match.subtype)
				((await sentToBot(match as SentTo, (id) => isBotUser(id, token)))
					? toBots
					: out
				).push(
					placeOf(match) +
						keepLineBreaks(await resolveMentions(match.text, token)),
				);
		if (page >= (result.messages?.paging?.pages ?? 1)) break;
	}
	return { lines: out.slice(0, limit), toBots };
}

/**
 * What I sent where a session left a draft: my messages in that channel (DM
 * drafts name the person, so their DM counts) or thread, after `afterMs`,
 * oldest first. Search, like slackMySentMessages: history is held to a call a
 * minute. Empty when Slack won't say or I sent nothing.
 */
export async function slackMySentAfter(
	channel: string,
	thread: string | null,
	afterMs: number,
): Promise<string[]> {
	const token = slackToken();
	if (!token) return [];
	type Match = {
		ts?: string;
		text?: string;
		subtype?: string;
		permalink?: string;
		// A DM's match names the other person in `user` or `name`.
		channel?: { id?: string; user?: string; name?: string };
	};
	try {
		const me = await getIdentity(token);
		// `after:` is a whole day and exclusive: the day before covers the draft's.
		const day = new Date(afterMs - 24 * 60 * 60 * 1000)
			.toISOString()
			.slice(0, 10);
		const result = await slackApi<
			SlackResponse & { messages?: { matches?: Match[] } }
		>(
			"search.messages",
			{
				query: `from:<@${me.userId}> after:${day}`,
				sort: "timestamp",
				sort_dir: "desc",
				count: "100",
			},
			token,
		);
		const mine = (result.messages?.matches ?? []).filter(
			(match) =>
				!match.subtype &&
				match.text &&
				Number(match.ts) * 1000 > afterMs &&
				[match.channel?.id, match.channel?.user, match.channel?.name].includes(
					channel,
				) &&
				(!thread ||
					match.ts === thread ||
					match.permalink?.includes(`thread_ts=${thread}`)),
		);
		const out: string[] = [];
		for (const match of mine.reverse()) {
			if (await sentToBot(match as SentTo, (id) => isBotUser(id, token)))
				continue;
			out.push(keepLineBreaks(await resolveMentions(match.text ?? "", token)));
		}
		return out;
	} catch {
		return [];
	}
}

/**
 * A file from a thread (a screenshot, a log), fetched with Odin's Slack token.
 * Only files.slack.com links: the token is never sent anywhere else. Null
 * when Slack refuses - a token from before `files:read` was asked for.
 */
export async function slackFile(url: string): Promise<Response | null> {
	const token = slackToken();
	if (!token || new URL(url).hostname !== "files.slack.com") return null;
	const res = await fetch(url, {
		headers: { Authorization: `Bearer ${token}` },
	});
	// Slack answers a missing scope with its HTML sign-in page, not a 403.
	const type = res.headers.get("content-type") ?? "";
	return res.ok && !type.startsWith("text/html") ? res : null;
}

/**
 * A thread link read with Odin's own Slack token, for a session that has no
 * Slack MCP (see main/lib/read-link.ts). Messages come whole; null when the link
 * isn't a message or Slack won't answer.
 */
export function slackThreadText(url: string): Promise<string | null> {
	const match = /\/archives\/([\w-]+)\/p(\d{10})(\d{6})/.exec(url);
	if (!match) return Promise.resolve(null);
	const [, channel, secs, micros] = match;
	return slackConversation(`${channel}:${secs}.${micros}`, 4000);
}

/**
 * What a Slack link points at, for the brief's "My links": the channel, who
 * posted, and the message's first real line - so three "Slack thread" links
 * read as three different conversations.
 *
 * `reactions.get` rather than `conversations.history`: it returns the message
 * on the `reactions:read` scope the queue already has. Cached per link - a
 * message's opening line doesn't change - and null on anything Slack won't
 * answer, which leaves the link on its plain label.
 */
const previews = new Map<string, SlackPreview>();
export interface SlackPreview {
	channel: string | null;
	author: string | null;
	/** The first real line, for the link itself. */
	text: string;
	/** The whole message, for hovering over it. */
	full: string;
}
async function slackPreview(url: string): Promise<SlackPreview | null> {
	const cached = previews.get(url);
	if (cached) return cached;
	const token = slackToken();
	const match = /\/archives\/([\w-]+)\/p(\d{10})(\d{6})/.exec(url);
	if (!token || !match) return null;
	const [, channel, secs, micros] = match;
	try {
		const res = await slackApi<
			SlackResponse & {
				message?: {
					text?: string;
					attachments?: SlackAttachment[];
					user?: string;
				};
			}
		>(
			"reactions.get",
			{ channel, timestamp: `${secs}.${micros}`, full: "true" },
			token,
		);
		const [channelName, author, text] = await Promise.all([
			lookupChannelName(channel, token),
			lookupUserName(res.message?.user ?? null, token),
			resolveMentions(messageBody(res.message ?? {}), token),
		]);
		const preview = {
			channel: channelLabel(channelName),
			author,
			text: toTitle(text),
			full: text,
		};
		previews.set(url, preview);
		return preview;
	} catch {
		// reactions.get refuses some conversations - a group DM is one - that
		// the reaction queue already stored. Not cached: Slack may answer later.
		const row = localDb
			.select()
			.from(slackReactions)
			.where(
				and(
					eq(slackReactions.channelId, channel),
					eq(slackReactions.messageTs, `${secs}.${micros}`),
				),
			)
			.get();
		return row
			? {
					channel: channelLabel(row.channelName),
					author: row.authorName,
					text: toTitle(row.text),
					full: row.text,
				}
			: null;
	}
}

export interface ReactionRow {
	id: string;
	/** A model's name for the task once written, the first line until then. */
	title: string;
	text: string;
	channelId: string;
	/** Display-ready: `#eng` for a channel, a member list for a group DM. */
	channelName: string | null;
	authorName: string | null;
	permalink: string | null;
	/** Message post time (Slack ts), ISO. */
	postedAt: string;
	firstSeenAt: number;
	/** The :eyes: is gone from Slack, but the row was kept. */
	unreacted: boolean;
	done: boolean;
	status: ReactionStatus;
	/** Carries my launch reaction and hasn't been started: start it now. */
	autoLaunch: boolean;
	/** The message is only this image (a files.slack.com link). */
	image: string | null;
}

function readRows(): ReactionRow[] {
	return localDb
		.select()
		.from(slackReactions)
		.where(eq(slackReactions.profileId, activeProfileId()))
		.orderBy(sql`${slackReactions.messageTs} + 0 desc`)
		.limit(500)
		.all()
		.map((row) => ({
			id: row.id,
			title: taskTitle(row.summaryTitle, row.text),
			text: row.text,
			channelId: row.channelId,
			channelName: channelLabel(row.channelName),
			authorName: row.authorName,
			permalink: row.permalink,
			postedAt: new Date(Number(row.messageTs) * 1000).toISOString(),
			firstSeenAt: row.firstSeenAt,
			unreacted: row.unreactedAt !== null,
			done: row.doneAt !== null,
			status: reactionStatus(row),
			autoLaunch:
				launchRequested.has(row.id) &&
				!isLaunchClaimed(row.id) &&
				reactionStatus(row) === "Not started",
			image: onlyImage(row.text),
		}));
}

/**
 * Ask a model to name each row still going by its first line. Only rows that
 * wait in the queue: a started one has a session card with a title of its own,
 * and a done or unreacted one is off the list. The title shows on the next poll.
 */
function nameNewRows(): void {
	const rows = localDb
		.select()
		.from(slackReactions)
		.where(
			and(
				eq(slackReactions.profileId, activeProfileId()),
				isNull(slackReactions.summaryTitle),
				isNull(slackReactions.doneAt),
				isNull(slackReactions.unreactedAt),
				isNull(slackReactions.startedAt),
			),
		)
		.all();
	if (rows.length === 0) return;
	void import("main/lib/slack-task-title").then(({ warmSlackTitles }) =>
		warmSlackTitles(
			rows.map((row) => ({ id: row.id, text: row.text })),
			{
				read: (id) => slackConversation(id),
				save: (id, title) =>
					localDb
						.update(slackReactions)
						.set({ summaryTitle: title })
						.where(eq(slackReactions.id, id))
						.run(),
			},
		),
	);
}

export const createSlackRouter = () => {
	return router({
		/**
		 * The queue. Syncs from Slack first, but a sync failure returns the stored
		 * rows with an error string instead of throwing - a flaky token or a
		 * rate limit shouldn't blank the view.
		 */
		reactions: publicProcedure.query(async () => {
			const token = slackToken();
			const reaction = queueReaction();
			let syncError: string | null = null;
			if (token) {
				try {
					await syncReactions(token, reaction);
				} catch (error) {
					syncError = error instanceof Error ? error.message : String(error);
				}
				// Auto-eyes rides the same poll: it's tiny (one search, up to a few
				// writes), and a failure there shouldn't blank the queue view.
				try {
					await syncAutoEyesMentions(token);
				} catch (error) {
					console.error(
						"[auto-eyes] sync failed",
						error instanceof Error ? error.message : String(error),
					);
				}
			}
			// Rows already stored get named with or without a sync: a thread
			// Slack won't read is named from the message alone.
			nameNewRows();
			return {
				rows: readRows(),
				syncError,
				connected: token !== null,
				reaction,
				launchReaction: launchReaction(),
			};
		}),

		/**
		 * Library's Slack rows: messages you reacted :bookmark: on. Read live
		 * from Slack, not stored - un-reacting takes one off. Up to
		 * BOOKMARK_PAGES pages of your newest reactions, so a bookmark behind
		 * that many newer reactions of any kind drops off.
		 */
		bookmarks: publicProcedure.query(async () => {
			const token = slackToken();
			if (!token) return { rows: [], connected: false, error: null };
			try {
				const me = await getIdentity(token);
				const items: SlackReactionsListItem[] = [];
				let cursor = "";
				for (let page = 0; page < BOOKMARK_PAGES; page++) {
					const res = await slackApi<
						SlackResponse & {
							items?: SlackReactionsListItem[];
							response_metadata?: { next_cursor?: string };
						}
					>(
						"reactions.list",
						{
							user: me.userId,
							limit: "100",
							full: "true",
							...(cursor && { cursor }),
						},
						token,
					);
					items.push(...(res.items ?? []));
					cursor = res.response_metadata?.next_cursor ?? "";
					if (!cursor) break;
				}
				const saved = pickEyedMessages(
					items,
					me.userId,
					SAVE_REACTION,
					SAVE_REACTION,
				);
				const rows = await Promise.all(
					saved.map(async (message) => {
						const [channelName, authorName, text] = await Promise.all([
							lookupChannelName(message.channelId, token),
							lookupUserName(message.authorId, token),
							resolveMentions(message.text, token),
						]);
						return {
							id: message.id,
							text,
							channelName,
							authorName,
							at: Number(message.messageTs) * 1000,
							permalink:
								message.permalink ??
								(me.teamUrl
									? buildPermalink({
											teamUrl: me.teamUrl,
											channelId: message.channelId,
											messageTs: message.messageTs,
											threadTs: message.threadTs,
										})
									: null),
						};
					}),
				);
				return { rows, connected: true, error: null };
			} catch (error) {
				return {
					rows: [],
					connected: true,
					error: error instanceof Error ? error.message : String(error),
				};
			}
		}),

		/** Names for Slack user ids, so a copied <@U123> pastes as "@Name". */
		userNames: publicProcedure
			.input(z.object({ ids: z.array(z.string()) }))
			.query(async ({ input }) => {
				const token = slackToken();
				if (!token) return {};
				const pairs = await Promise.all(
					input.ids.map(
						async (id) => [id, await lookupUserName(id, token)] as const,
					),
				);
				return Object.fromEntries(
					pairs.filter((pair): pair is readonly [string, string] => !!pair[1]),
				);
			}),

		/**
		 * Everyone in the workspace by name, for the "Waiting on" suggestions.
		 * Bots, apps and deactivated accounts are left out.
		 */
		people: publicProcedure.query(async () => {
			const names = new Set((await slackPeople()).map((p) => p.name));
			return [...names].sort((a, b) => a.localeCompare(b));
		}),

		/**
		 * The workspace's custom emoji, name to image url, so `:dancing-odin:`
		 * draws as Slack draws it. Empty without a token or the `emoji:read`
		 * scope: those stay shortcodes.
		 */
		customEmoji: publicProcedure.query(async () => {
			const token = slackToken();
			if (!token) return {};
			try {
				const { emoji } = await slackRead<
					SlackResponse & { emoji?: Record<string, string> }
				>("emoji.list", {}, token);
				return customEmojiUrls(emoji ?? {});
			} catch {
				return {};
			}
		}),

		/** The conversation around a queued message, for its task to show. */
		conversation: publicProcedure
			.input(z.object({ id: z.string() }))
			.query(({ input }) => slackMessagesAround(input.id)),

		/** Each text with Slack's raw markup as names: `<@U123>` is "@Name". */
		readable: publicProcedure
			.input(z.object({ texts: z.array(z.string()) }))
			.mutation(({ input }) => Promise.all(input.texts.map(slackReadable))),

		/** Channel, author and opening line for each Slack link, keyed by url. */
		previews: publicProcedure
			.input(z.object({ urls: z.array(z.string()) }))
			.query(async ({ input }) =>
				Object.fromEntries(
					await Promise.all(
						input.urls.map(
							async (url) => [url, await slackPreview(url)] as const,
						),
					),
				),
			),

		/**
		 * Watch for a different emoji - the one that queues, or with `launch` the
		 * one that queues and starts. Rows already queued are left alone.
		 */
		setReaction: publicProcedure
			.input(z.object({ name: z.string(), launch: z.boolean().optional() }))
			.mutation(({ input }) => {
				const reaction = normalizeReaction(input.name);
				updateOdinConfig(
					input.launch
						? { slackLaunchReaction: reaction }
						: { slackReaction: reaction },
				);
				return { reaction };
			}),

		/**
		 * Stamped when a session is launched, which is what puts a row in the
		 * "In progress" pill. First launch wins, so re-opening a session later
		 * doesn't reset when the work actually started. Set in every profile that
		 * has the message, as setDone is: see
		 * insertSlackReaction.
		 */
		markStarted: publicProcedure
			.input(z.object({ id: z.string() }))
			.mutation(({ input }) => {
				localDb
					.update(slackReactions)
					.set({ startedAt: Date.now() })
					.where(
						and(
							eq(slackReactions.id, input.id),
							isNull(slackReactions.startedAt),
						),
					)
					.run();
				return { ok: true };
			}),

		/**
		 * Take a row for an auto-start. Only the first call gets true, so a
		 * window that remounted or reloaded mid-launch can't start it twice.
		 */
		claimLaunch: publicProcedure
			.input(z.object({ id: z.string() }))
			.mutation(({ input }) => ({ claimed: claimLaunch(input.id) })),

		/**
		 * Settings > Personalization: may sessions send Slack messages as me,
		 * not only draft them? Off by default. Switching rewrites Claude's
		 * settings on this computer at once; a remote host's are rewritten at
		 * each session start there.
		 */
		sendAllowed: publicProcedure.query(
			() => readOdinConfig().slackSendAllowed === true,
		),
		setSendAllowed: publicProcedure
			.input(z.object({ allowed: z.boolean() }))
			.mutation(({ input }) => {
				updateOdinConfig({ slackSendAllowed: input.allowed || undefined });
				createClaudeSettingsJson();
				return input.allowed;
			}),

		/**
		 * Settings > Connections > Slack: auto-react the Queue emoji on new
		 * messages that @-mention me. Off by default; turning it on asks for
		 * `reactions:write` on the next Reconnect.
		 */
		autoEyesMentions: publicProcedure.query(
			() => readOdinConfig().slackAutoEyesMentions === true,
		),
		setAutoEyesMentions: publicProcedure
			.input(z.object({ enabled: z.boolean() }))
			.mutation(({ input }) => {
				updateOdinConfig({
					slackAutoEyesMentions: input.enabled || undefined,
					// New baseline each time it comes back on, so an old history isn't
					// swept in the next sync; the cursor too, so one reset is clean.
					...(input.enabled && {
						slackAutoEyesSince: Date.now(),
						slackAutoEyesLastTs: undefined,
					}),
				});
				return input.enabled;
			}),

		/**
		 * The sessions whose card says "Let this session send Slack messages",
		 * sent by the board whenever a tick changes. While sending is off for
		 * every session, these alone may send (main/lib/slack-send-panes.ts).
		 */
		setSendPanes: publicProcedure
			.input(z.object({ paneIds: z.array(z.string()).max(1000) }))
			.mutation(async ({ input }) => {
				const { setSlackSendPanes } = await import("main/lib/slack-send-panes");
				setSlackSendPanes(input.paneIds);
				createClaudeSettingsJson();
			}),

		/** Local-only handled marker - Slack is never written to. */
		setDone: publicProcedure
			.input(z.object({ id: z.string(), done: z.boolean() }))
			.mutation(({ input }) => {
				localDb
					.update(slackReactions)
					.set({ doneAt: input.done ? Date.now() : null })
					.where(eq(slackReactions.id, input.id))
					.run();
				return { ok: true };
			}),

		/** Drop a row outright (it comes back if the reaction is still there). */
		remove: publicProcedure
			.input(z.object({ id: z.string() }))
			.mutation(({ input }) => {
				localDb
					.delete(slackReactions)
					.where(
						and(
							eq(slackReactions.profileId, activeProfileId()),
							eq(slackReactions.id, input.id),
						),
					)
					.run();
				return { ok: true };
			}),
	});
};
