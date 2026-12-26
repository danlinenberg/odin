import { cn } from "@odin/ui/utils";
import type { ThreadActivity } from "lib/trpc/routers/work";
import type { TranscriptMessage } from "main/lib/claude-sessions/claude-sessions";
import { useEffect, useRef } from "react";
import { LuBellRing } from "react-icons/lu";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { useTabsStore } from "renderer/stores/tabs/store";
import { profileOf } from "shared/odin-profile";
import { PING_LINE } from "shared/ping-check";
import type { PaneStatus } from "shared/tabs-types";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { usePaneMeta } from "../hooks/usePaneMeta";
import { PILL } from "./pill";

/** A thread you asked to hear about, and the session it belongs to. */
export interface Watch {
	title: string;
	/** The session to open when someone replies. */
	paneId?: string;
	/** The newest reply seen so far ("" = none yet). Unset until the first check. */
	stamp?: string;
	/** A reply from someone else you haven't written in the session since. */
	reply?: string;
	/** The thread itself, for Open once the session is closed. */
	url?: string;
	/** "Ping me when...": what the session's Claude watches for. */
	condition?: string;
	/** Where the condition watch reads from (ms): its start, then its last ping. */
	since?: number;
	/** What a condition watch's last ping says happened. */
	event?: ConditionEvent;
	/** The session's profile: the bar shows a ping only on that board. */
	profile?: string;
}

/** "New": it can happen again (a reply), so the watch goes on. */
export type ConditionEvent = "Happened" | "New" | "Gave up";

/** The profile a session was started under (unset = the default one). */
function profileOfPane(paneId: string): string | undefined {
	return useTabsStore.getState().panes[paneId]?.odinProfile;
}

/** Watch keys for "Ping me when...": `when:<paneId>:<since>`. */
export const WHEN = "when:";
/** What tells a session's condition watches apart in Claude's ping line. */
const watchId = (key: string) => key.slice(key.lastIndexOf(":") + 1);
/** The stamp of a condition watch that fired: it is not checked again. */
const FIRED = "fired";

/**
 * "Ping me": the sessions whose Slack thread or Jira ticket you want a banner
 * for whenever someone answers in it, or whose PR you want one for once it's
 * approved. Keyed by what's watched (`slack:<channel>:<ts>`, `jira:<KEY>`,
 * `pr:<url>`); one session can hold a thread and a PR. Bounded by hand - a
 * watch only exists because you turned it on in the session's menu.
 */
export const useReplyWatch = create<{
	watches: Record<string, Watch>;
	/**
	 * Ping me on or off for the session: watch all of `keys`, or stop its
	 * thread and PR watches. A "Ping me when..." is a separate ask and stays.
	 */
	toggle: (keys: string[], title: string, paneId: string) => void;
	/** Stop every watch the session has, "Ping me when..." included. */
	stop: (paneId: string) => void;
	/** Take the session's watches off, and hand them over for a later resume. */
	release: (paneId: string) => Record<string, Watch>;
	/** A resumed session's new pane takes back the watches `release` gave. */
	restore: (watches: Record<string, Watch>, paneId: string) => void;
	/** Drop the watches of sessions that are no longer on the board. */
	dropClosed: (panes: Record<string, unknown>) => void;
	/** A watched session found more to watch - a draft it left since. */
	add: (keys: string[], paneId: string) => void;
	setStamps: (
		stamps: Record<string, string>,
		replies?: Record<string, string>,
		urls?: Record<string, string | null>,
	) => void;
	/** "Ping me when...": the session's Claude watches for `condition`. Returns the watch's id. */
	watchFor: (condition: string, title: string, paneId: string) => string;
	/**
	 * Stop watching: drop the session's "Ping me when..." watches, running or
	 * fired, so its "Happened" ping clears too. Its thread and PR watches stay.
	 */
	stopWatchFor: (paneId: string) => void;
	/** Claude said the condition happened, happened again, or gave up on it. */
	fire: (key: string, outcome: ConditionOutcome) => void;
	/** You wrote in the session: its reply is answered. */
	seen: (paneId: string) => void;
	/** The ✕ on one ping: only that ping is read. */
	dismiss: (key: string) => void;
}>()(
	persist(
		(set, get) => ({
			watches: {},
			toggle: (keys, title, paneId) =>
				set((s) => {
					const rest = Object.fromEntries(
						Object.entries(s.watches).filter(
							([key, w]) => w.paneId !== paneId || key.startsWith(WHEN),
						),
					);
					const on = Object.keys(rest).length < Object.keys(s.watches).length;
					return {
						watches: on
							? rest
							: {
									...rest,
									...Object.fromEntries(
										keys.map((k) => [
											k,
											{ title, paneId, profile: profileOfPane(paneId) },
										]),
									),
								},
					};
				}),
			stop: (paneId) =>
				set((s) => ({
					watches: Object.fromEntries(
						Object.entries(s.watches).filter(([, w]) => w.paneId !== paneId),
					),
				})),
			release: (paneId) => {
				const released = Object.fromEntries(
					Object.entries(get().watches).filter(([, w]) => w.paneId === paneId),
				);
				if (Object.keys(released).length) get().stop(paneId);
				return released;
			},
			restore: (watches, paneId) =>
				set((s) => ({
					watches: {
						...Object.fromEntries(
							Object.entries(watches).map(([key, w]) => [
								key,
								{ ...w, paneId },
							]),
						),
						// Another session may have started watching the same thread since.
						...s.watches,
					},
				})),
			dropClosed: (panes) =>
				set((s) => {
					const open = Object.entries(s.watches).filter(
						([, w]) => !w.paneId || panes[w.paneId],
					);
					return open.length === Object.keys(s.watches).length
						? s
						: { watches: Object.fromEntries(open) };
				}),
			add: (keys, paneId) =>
				set((s) => {
					// Only a session you turned Ping me on for: a "Ping me when..."
					// watch asks for that one thing, not its PRs' approvals or replies.
					const title = Object.entries(s.watches).find(
						([key, w]) => w.paneId === paneId && !key.startsWith(WHEN),
					)?.[1].title;
					const fresh = keys.filter((k) => !s.watches[k]);
					if (title === undefined || !fresh.length) return s;
					return {
						watches: {
							...s.watches,
							...Object.fromEntries(
								fresh.map((k) => [
									k,
									{ title, paneId, profile: profileOfPane(paneId) },
								]),
							),
						},
					};
				}),
			setStamps: (stamps, replies = {}, urls = {}) =>
				set((s) => ({
					watches: Object.fromEntries(
						Object.entries(s.watches).map(([key, watch]) => [
							key,
							key in stamps
								? {
										...watch,
										// Never back: a lookup that comes back older isn't the thread.
										stamp:
											watch.stamp === undefined ||
											isNewer(stamps[key] ?? "", watch.stamp)
												? stamps[key]
												: watch.stamp,
										reply: replies[key] ?? watch.reply,
										url: urls[key] ?? watch.url,
									}
								: watch,
						]),
					),
				})),
			watchFor: (condition, title, paneId) => {
				const since = Date.now();
				const key = `${WHEN}${paneId}:${since}`;
				set((s) => ({
					watches: {
						...s.watches,
						[key]: {
							title,
							paneId,
							condition,
							since,
							profile: profileOfPane(paneId),
						},
					},
				}));
				return watchId(key);
			},
			stopWatchFor: (paneId) =>
				set((s) => ({
					watches: Object.fromEntries(
						Object.entries(s.watches).filter(
							([key, w]) => !key.startsWith(WHEN) || w.paneId !== paneId,
						),
					),
				})),
			fire: (key, { event, detail, at }) =>
				set((s) => {
					const watch = s.watches[key];
					if (!watch) return s;
					return {
						watches: {
							...s.watches,
							[key]:
								event === "New"
									? {
											...watch,
											since: at + 1,
											event,
											reply: detail || watch.condition || watch.title,
										}
									: {
											...watch,
											stamp: FIRED,
											event,
											reply: watch.condition ?? watch.title,
										},
						},
					};
				}),
			// A condition watch that fired is done once you've read it.
			seen: (paneId) =>
				set((s) =>
					Object.values(s.watches).some((w) => w.paneId === paneId && w.reply)
						? {
								watches: Object.fromEntries(
									Object.entries(s.watches).flatMap(([key, watch]) =>
										watch.paneId !== paneId
											? [[key, watch]]
											: watch.stamp === FIRED && key.startsWith(WHEN)
												? []
												: [[key, { ...watch, reply: undefined }]],
									),
								),
							}
						: s,
				),
			dismiss: (key) =>
				set((s) => {
					const watch = s.watches[key];
					if (!watch?.reply) return s;
					const { [key]: _, ...rest } = s.watches;
					// Like seen: a condition watch that fired is done once read.
					return {
						watches:
							watch.stamp === FIRED && key.startsWith(WHEN)
								? rest
								: { ...s.watches, [key]: { ...watch, reply: undefined } },
					};
				}),
		}),
		{ name: "odin-reply-watch" },
	),
);

const SLACK_LINK =
	/slack\.com\/archives\/([A-Z0-9]+)\/p(\d{10})(\d{6})(?:\S*?[?&]thread_ts=(\d+\.\d+))?/;
const SLACK_ID = /^[A-Z0-9]+:\d+\.\d+$/;
/** A browse link anywhere, or a title that opens with the key - "ABC-12: Fix x". */
const JIRA_KEY = /\/browse\/([A-Z][A-Z0-9_]+-\d+)|^([A-Z][A-Z0-9_]+-\d+):/m;

/**
 * The thread a session is about, as a watch key: the Slack message it was
 * started from, else the first Slack link or Jira ticket in its title, brief
 * or the links the session panel shows. A link to a reply watches the thread
 * it sits in. Null when it has none - the menu then has nothing to offer.
 */
export function sessionThread(pane: {
	odinPageId?: string;
	odinTaskTitle?: string;
	odinBrief?: string;
	brief?: string;
	links?: (string | null | undefined)[];
}): string | null {
	if (pane.odinPageId && SLACK_ID.test(pane.odinPageId))
		return `slack:${pane.odinPageId}`;
	const text = [
		pane.odinTaskTitle,
		pane.odinBrief,
		pane.brief,
		...(pane.links ?? []),
	]
		.filter(Boolean)
		.join("\n");
	const slack = SLACK_LINK.exec(text);
	if (slack)
		return `slack:${slack[1]}:${slack[4] ?? `${slack[2]}.${slack[3]}`}`;
	const jira = JIRA_KEY.exec(text);
	const key = jira?.[1] ?? jira?.[2];
	return key ? `jira:${key}` : null;
}

/**
 * What a watch's ping says happened: a PR gets approved, a thread gets a
 * reply, a condition happens (or Claude gave up watching for it).
 */
export function watchEvent(key: string, watch?: Watch): string {
	if (key.startsWith(WHEN)) return watch?.event ?? "Happened";
	return key.startsWith("pr:") ? "Approved" : "New reply";
}

/** Whether the session's Claude is still watching for a "Ping me when...". */
export function watchingFor(
	watches: Record<string, Watch>,
	paneId: string,
): boolean {
	return Object.entries(watches).some(
		([key, w]) =>
			key.startsWith(WHEN) && w.paneId === paneId && w.stamp !== FIRED,
	);
}

/** Whether the session has a "Ping me when..." watch, running or fired. */
export function hasWatchFor(
	watches: Record<string, Watch>,
	paneId: string,
): boolean {
	return Object.entries(watches).some(
		([key, w]) => key.startsWith(WHEN) && w.paneId === paneId,
	);
}

/** The conditions the session's Claude is still watching for, oldest first. */
export function watchConditions(
	watches: Record<string, Watch>,
	paneId: string,
): string[] {
	return Object.entries(watches)
		.filter(
			([key, w]) =>
				key.startsWith(WHEN) &&
				w.paneId === paneId &&
				w.stamp !== FIRED &&
				!!w.condition,
		)
		.sort(([, a], [, b]) => (a.since ?? 0) - (b.since ?? 0))
		.map(([, w]) => w.condition as string);
}

/**
 * What Odin types into the session for "Stop watching": Claude cancels the
 * checks it scheduled for the watch, so nothing keeps checking for a ping
 * Odin no longer shows.
 */
export function stopWatchPrompt(conditions: string[]): string {
	return [
		"Stop watching. I no longer want a ping for:",
		...conditions.map((c) => `- ${c}`),
		"Cancel every check you scheduled for it (CronDelete each CronCreate job, end any /loop) and don't check it again. Don't reply ODIN PING for it. Then say in one line that you stopped.",
	].join("\n");
}

/**
 * What Odin types into the session for "Ping me when...". Claude checks the
 * condition with its own tools and skills - Odin has no connector for a
 * Datadog log, a deploy or an edit job - and ends with one line Odin reads.
 */
export function conditionPrompt(condition: string, id: string): string {
	return [
		`Ping me when: ${condition}`,
		"Count only what the condition says, where it says it. A watch on a reply in a thread counts only a reply in that thread, not a DM, another channel or another thread from the same person. Never widen what you check.",
		"Watch for this yourself, with your tools and skills. Check it now, then again once an hour (a recurring CronCreate job or /loop 1h works; never more often), and keep watching until it happens - however long that takes. Don't ask me anything while you watch, and never give up on it.",
		`If it can happen only once (a deploy is done, an edit finished): when it happens, reply with this line on its own and stop: ODIN PING ${id}: HAPPENED - <one short line on what you saw>`,
		`If it can happen again (someone replies, a message or comment comes in): each time, reply with this line on its own and keep watching for the next one: ODIN PING ${id}: NEW - <one short line on what you saw>. Ping once for each new one, never again for one you already pinged about, and keep going until I tell you to stop.`,
		"Write the ODIN PING line above into the prompt of every check you schedule: Odin tells a check by it, and hides the ones that found nothing from the chat.",
		"A tool or connector that fails, disconnects or needs re-auth is not a reason to stop: try another way to check it (another tool, skill or API), and keep retrying at your interval - connectors often come back.",
		"The watch never expires. If your scheduled checks can expire (a recurring CronCreate job expires after 7 days, and so does /loop), create them again before they expire, so the watch never lapses.",
		"If the conversation is compacted, the watch goes on: keep this whole instruction, word for word, in the summary, and carry on checking after it.",
	].join("\n");
}

/**
 * What Odin types into a watching session whose Claude restarted. The checks
 * Claude scheduled (CronCreate, /loop) lived in the old process, so nothing
 * checks any more until it schedules them again.
 */
export function resumeWatchPrompt(condition: string, id: string): string {
	return [
		"This session restarted, and the checks you scheduled for the watch below stopped with it. Check it now, then schedule your checks again. If one is still scheduled, don't add a second.",
		conditionPrompt(condition, id),
	].join("\n");
}

/**
 * The "Ping me when..." watches to re-arm: their session's Claude was gone
 * and is back (resumed, relaunched, respawned), or its terminal was replaced
 * between two looks (Restart session and Odin's own restarts respawn it in
 * under a second, so it is never seen gone). Both map a session with Claude
 * in it to when its terminal started. `before` is null until the first look -
 * a Claude already running then kept its checks.
 */
export function restartedWatches(
	watches: Record<string, Watch>,
	before: ReadonlyMap<string, string | undefined> | null,
	now: ReadonlyMap<string, string | undefined>,
): { paneId: string; condition: string; id: string }[] {
	if (!before) return [];
	return Object.entries(watches).flatMap(([key, w]) =>
		key.startsWith(WHEN) &&
		w.stamp !== FIRED &&
		w.condition &&
		w.paneId &&
		now.has(w.paneId) &&
		(!before.has(w.paneId) || before.get(w.paneId) !== now.get(w.paneId))
			? [{ paneId: w.paneId, condition: w.condition, id: watchId(key) }]
			: [],
	);
}

const EVENTS: Record<string, ConditionEvent> = {
	HAPPENED: "Happened",
	NEW: "New",
	"GAVE UP": "Gave up",
};

export interface ConditionOutcome {
	event: ConditionEvent;
	detail: string;
	/** When Claude said it (ms). */
	at: number;
}

/**
 * The first line Claude pings a condition watch with, in a reply after `since`.
 * Only Claude's own lines count, and only ones that start with it: the prompt
 * quotes it, and a reply can promise it ("I'll reply `ODIN PING: ...`").
 * A line with another watch's id is not this one's; one with no id counts.
 * A placeholder left in (`<what I saw>`) is the template, not news.
 */
export function conditionOutcome(
	messages: Pick<TranscriptMessage, "role" | "text" | "at">[],
	since: number,
	id: string,
): ConditionOutcome | null {
	for (const message of messages) {
		if (message.role !== "assistant") continue;
		const at = Date.parse(message.at ?? "");
		if (!(at >= since)) continue;
		for (const [, tag, word = "", rest = ""] of message.text.matchAll(
			PING_LINE,
		)) {
			if (tag && tag !== id) continue;
			const detail = rest.replace(/[*_`]+$/, "").trim();
			if (detail.startsWith("<")) continue;
			const event = EVENTS[word.toUpperCase()];
			if (event) return { event, detail, at };
		}
	}
	return null;
}

/**
 * The pings you haven't answered, as the board's Reminders bar lists them:
 * a reply or approval on a watch that still knows its session.
 */
export function unreadPings(
	watches: Record<string, Watch>,
	profileId: string,
): (Omit<Watch, "event"> & { key: string; event: string })[] {
	return Object.entries(watches)
		.filter(
			([, w]) =>
				w.reply &&
				w.paneId &&
				profileOf(w.profile ?? profileOfPane(w.paneId)) === profileId,
		)
		.map(([key, w]) => ({ ...w, key, event: watchEvent(key, w) }));
}

/**
 * Whether stamp `now` is past `seen`. Slack ts and Jira dates only grow, so a
 * check that reads an older one - a DM's inline lookup Slack rate-limited, so
 * the thread's older reply wins - isn't news. Comparing with `!==` made the
 * same reply ping again the next minute, after its ✕.
 */
export function isNewer(now: string, seen: string): boolean {
	if (now && seen) {
		const [a, b] = [Number(now), Number(seen)];
		if (!Number.isNaN(a) && !Number.isNaN(b)) return a > b;
		const [da, db] = [Date.parse(now), Date.parse(seen)];
		if (!Number.isNaN(da) && !Number.isNaN(db)) return da > db;
	}
	return now > seen;
}

/**
 * The watches with a new reply from someone else. A thread's first check only
 * records where it stands: the replies already there are why you watched it,
 * not news. A PR already approved by its first check is news - approval is
 * what you asked to hear about.
 */
export function newReplies(
	watches: Record<string, Watch>,
	activity: Record<string, ThreadActivity>,
): string[] {
	return Object.keys(activity).filter((key) => {
		const seen = watches[key]?.stamp;
		const now = activity[key];
		const first = seen === undefined;
		return (
			!!now &&
			!now.byMe &&
			(first || isNewer(now.stamp, seen)) &&
			(!first || key.startsWith("pr:"))
		);
	});
}

/**
 * Check every watched session's thread on launch and every minute after, and ping
 * for each one someone replied in. Mounted in the shell, so it runs whatever
 * screen is open.
 */
export function useReplyWatcher(openSession: (paneId: string) => void): void {
	const open = useRef(openSession);
	open.current = openSession;
	useEffect(() => {
		const tick = async () => {
			// An empty board may be one that hasn't loaded: it closes nothing.
			const { panes } = useTabsStore.getState();
			if (Object.keys(panes).length) useReplyWatch.getState().dropClosed(panes);
			void checkConditions((paneId) => open.current(paneId));
			const { watches, setStamps } = useReplyWatch.getState();
			const keys = Object.keys(watches).filter((k) => !k.startsWith(WHEN));
			if (!keys.length) return;
			const after = (prefix: string) =>
				keys
					.filter((k) => k.startsWith(prefix))
					.map((k) => k.slice(prefix.length));
			const activity = await electronTrpcClient.work.threadActivity
				.query({
					slack: after("slack:"),
					jira: after("jira:"),
					prs: after("pr:"),
				})
				.catch(() => ({}) as Record<string, ThreadActivity>);
			const replies: Record<string, string> = {};
			for (const key of newReplies(watches, activity)) {
				const watch = watches[key];
				replies[key] =
					activity[key]?.text ??
					(key.startsWith("pr:")
						? "Your PR was approved."
						: "Someone replied in the thread.");
				const note = new Notification(
					`${watchEvent(key)}: ${watch?.title ?? key}`,
					{
						body: replies[key],
					},
				);
				note.onclick = () => {
					window.focus();
					if (watch?.paneId) open.current(watch.paneId);
				};
			}
			setStamps(
				Object.fromEntries(
					Object.entries(activity).map(([key, a]) => [key, a.stamp]),
				),
				replies,
				Object.fromEntries(
					Object.entries(activity).map(([key, a]) => [key, a.url]),
				),
			);
		};
		void tick();
		const id = setInterval(() => void tick(), 60_000);
		return () => clearInterval(id);
	}, []);
	// A prompt you send turns the session to Working: that answers its reply.
	// A turn that ends may be the one that says the condition happened.
	useEffect(
		() =>
			useTabsStore.subscribe((now, before) => {
				for (const paneId of startedWorking(before.panes, now.panes))
					void seenIfYouWrote(paneId);
				if (stoppedWorking(before.panes, now.panes).length)
					void checkConditions((paneId) => open.current(paneId));
			}),
		[],
	);
}

function sessionIdOf(paneId: string): string | undefined {
	return (
		useTabsStore.getState().panes[paneId]?.claudeSessionId ??
		usePaneMeta.getState().sessionIdByPane[paneId]
	);
}

/**
 * A turn you started answers the session's pings. A turn a scheduled check
 * (CronCreate, /loop) or a background agent started doesn't: the watch's own
 * next check used to clear "Happened" from the bar before you saw it.
 */
async function seenIfYouWrote(paneId: string) {
	const { watches, seen } = useReplyWatch.getState();
	if (!Object.values(watches).some((w) => w.paneId === paneId && w.reply))
		return;
	const sessionId = sessionIdOf(paneId);
	if (sessionId) {
		const transcript = await electronTrpcClient.terminal.readClaudeTranscript
			.query({ sessionId })
			.catch(() => null);
		if (!startedByYou(transcript?.messages ?? [])) return;
	}
	seen(paneId);
}

/**
 * Whether the turn just started is yours: the transcript keeps only typed
 * prompts, so a scheduled turn leaves Claude's last reply at the end.
 */
export function startedByYou(messages: Pick<TranscriptMessage, "role">[]) {
	return messages.at(-1)?.role === "user";
}

/**
 * "Ping me when...": read each watching session's conversation for the line
 * its Claude pings with, and ping once it's there.
 */
async function checkConditions(open: (paneId: string) => void) {
	const { watches, fire } = useReplyWatch.getState();
	const pending = Object.entries(watches).filter(
		([key, w]) => key.startsWith(WHEN) && w.stamp !== FIRED && w.paneId,
	);
	for (const [key, watch] of pending) {
		const paneId = watch.paneId ?? "";
		const sessionId = sessionIdOf(paneId);
		if (!sessionId) continue;
		const transcript = await electronTrpcClient.terminal.readClaudeTranscript
			.query({ sessionId })
			.catch(() => null);
		const outcome = transcript
			? conditionOutcome(transcript.messages, watch.since ?? 0, watchId(key))
			: null;
		// Another check pinged it, or you stopped it, while this one was reading.
		if (!outcome || useReplyWatch.getState().watches[key] !== watch) continue;
		fire(key, outcome);
		const note = new Notification(
			`${outcome.event}: ${watch.condition ?? watch.title}`,
			{ body: outcome.detail || watch.title },
		);
		note.onclick = () => {
			window.focus();
			open(paneId);
		};
	}
}

/** The panes that just turned to Working - someone sent them a prompt. */
export function startedWorking(
	before: Record<string, { status?: PaneStatus }>,
	now: Record<string, { status?: PaneStatus }>,
): string[] {
	if (before === now) return [];
	return Object.keys(now).filter(
		(id) => now[id]?.status === "working" && before[id]?.status !== "working",
	);
}

/** The panes whose turn just ended. */
function stoppedWorking(
	before: Record<string, { status?: PaneStatus }>,
	now: Record<string, { status?: PaneStatus }>,
): string[] {
	return startedWorking(now, before);
}

/** Whether anything of this session's is watched. */
function useWatched(paneId: string): boolean {
	return useReplyWatch((s) =>
		Object.values(s.watches).some((w) => w.paneId === paneId),
	);
}

/** Whether a reply waits in the session that you haven't written back to. */
function useUnanswered(paneId: string): boolean {
	return useReplyWatch((s) =>
		Object.values(s.watches).some((w) => w.paneId === paneId && w.reply),
	);
}

/**
 * The session's unread ping as one line - "Approved: <PR title>", "New reply:
 * <text>" - so a ping says what fired, not just that something did.
 */
export function useUnreadPing(paneId: string): string | null {
	return useReplyWatch((s) => unreadPing(s.watches, paneId));
}

export function unreadPing(
	watches: Record<string, Watch>,
	paneId: string,
): string | null {
	const key = Object.keys(watches).find(
		(k) => watches[k]?.paneId === paneId && watches[k]?.reply,
	);
	const watch = key ? watches[key] : undefined;
	return key && watch ? `${watchEvent(key, watch)}: ${watch.reply}` : null;
}

/**
 * On a span around the bell, never the svg itself: Chromium can't run an SVG's
 * animation on the compositor, so a jiggling svg repainted the page every frame.
 */
const JIGGLE =
	"inline-block origin-top motion-safe:animate-[bell-jiggle_1.4s_ease-in-out_infinite]";

/**
 * The bell a watched session wears beside its title, like ★ on a starred one.
 * It jiggles while a reply waits and nobody has written in the session since.
 */
export function WatchMark({ paneId }: { paneId: string }) {
	const watched = useWatched(paneId);
	const ping = useUnreadPing(paneId);
	if (!watched) return null;
	return (
		<span
			title={
				ping
					? `${ping} - write in the session to stop the bell`
					: "Pinging you - right-click to stop"
			}
			className={cn(
				"mr-1 inline-block align-[-2px]",
				ping ? cn("text-attention", JIGGLE) : "text-primary",
			)}
		>
			<LuBellRing className="block size-3.5" />
		</span>
	);
}

/**
 * The unread reply on a watched session's card, so a missed ping still shows.
 * Writing in the session clears it.
 */
export function WatchReply({ paneId }: { paneId: string }) {
	const ping = useUnreadPing(paneId);
	if (!ping) return null;
	return (
		<div
			title={ping}
			className="mt-1 truncate text-[12px] font-medium text-attention"
		>
			<LuBellRing className="mr-1 inline size-3 align-[-2px]" aria-hidden />
			{ping}
		</div>
	);
}

/**
 * A list row's second line, only while there is an unread ping.
 */
export function WatchRowLine({ paneId }: { paneId: string }) {
	const ping = useUnreadPing(paneId);
	if (!ping) return null;
	return (
		<span
			title={ping}
			className="truncate text-[11px] font-medium text-attention"
		>
			{ping}
		</span>
	);
}

/** The drawer's pill for a watched session; clicking it stops the pings. */
export function WatchPill({
	paneId,
	onStop,
}: {
	paneId: string;
	/** Runs first: cancels the checks a "Ping me when..." has scheduled. */
	onStop: () => void;
}) {
	const watched = useWatched(paneId);
	const unanswered = useUnanswered(paneId);
	const stop = useReplyWatch((s) => s.stop);
	if (!watched) return null;
	return (
		<button
			type="button"
			title="Odin pings you when someone else replies in this session's thread, its PR is approved, or what you asked it to watch for happens. Click to stop."
			onClick={() => {
				onStop();
				stop(paneId);
			}}
			className={cn(
				"flex items-center gap-1 rounded-[5px] px-[7px] text-[11px] font-medium",
				PILL.brand,
			)}
		>
			<span className={cn("inline-flex", unanswered && JIGGLE)} aria-hidden>
				<LuBellRing className="size-3" />
			</span>
			Pinging you
		</button>
	);
}
