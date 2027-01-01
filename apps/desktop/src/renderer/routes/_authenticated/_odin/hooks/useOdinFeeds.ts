import { toast } from "@odin/ui/sonner";
import { useEffect, useMemo } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useSeenEmails, withSeenEmails } from "renderer/stores/seen-emails";

/** The feeds' poll: how old an answer may be before the phone's look fetches again. */
const POLL_MS = 120_000;

/**
 * Whether the phone's look fetches now: its refresh button always (`maxAgeMs`
 * 0), a plain look once per poll interval. Without the second, a feed that
 * keeps failing (signed out, offline) has no fresh answer and would be
 * fetched on every look, every few seconds.
 */
export const lookFetches = (lastLook: number, now: number, maxAgeMs: number) =>
	maxAgeMs === 0 || now - lastLook >= maxAgeMs;

let lastLook = 0;

/**
 * Every external feed Odin shows - my Slack :eyes: reactions, my Jira, my
 * PRs, the picked Notion database - mounted in one place. The shell calls it on boot so they all
 * sync in the background at launch (and on reload), and every view's Sync
 * button refreshes the lot instead of only what's on screen.
 *
 * Callers must share these exact inputs+options: React Query keys queries by
 * them, so a mismatch fetches again instead of reusing the warm cache.
 */
export function useOdinFeeds() {
	const { data: workConfig } = electronTrpc.work.getConfig.useQuery();
	const utils = electronTrpc.useUtils();

	const jira = electronTrpc.work.myJiraIssues.useQuery(
		{},
		{
			enabled: workConfig?.hasJira === true,
			refetchInterval: 120_000,
			staleTime: 120_000,
			refetchOnMount: false,
			placeholderData: (prev) => prev,
		},
	);

	const pulls = electronTrpc.work.myPullRequests.useQuery(undefined, {
		enabled: workConfig?.hasGithub === true,
		refetchInterval: 120_000,
		staleTime: 120_000,
		refetchOnMount: false,
		placeholderData: (prev) => prev,
	});

	// The query itself pulls from Slack, so the interval IS the poll. Slack's
	// reactions.list is tier 2 (~20 req/min) - 2 minutes is far inside it.
	const reactions = electronTrpc.slack.reactions.useQuery(undefined, {
		refetchInterval: 120_000,
		staleTime: 120_000,
		refetchOnMount: false,
		placeholderData: (prev) => prev,
	});

	// Unread inbox mail - one Atom fetch, so the 2-minute poll is nothing to Gmail.
	const emailQuery = electronTrpc.work.myEmails.useQuery(undefined, {
		enabled: workConfig?.hasGmail === true,
		refetchInterval: 120_000,
		staleTime: 120_000,
		refetchOnMount: false,
		placeholderData: (prev) => prev,
	});
	// The feed is unread-only: opening a mail in Gmail would drop it. Keep
	// every mail it showed until Done takes it.
	const seenEmails = useSeenEmails((s) => s.seen);
	const rememberEmails = useSeenEmails((s) => s.remember);
	useEffect(() => {
		if (emailQuery.data) rememberEmails(emailQuery.data.emails);
	}, [emailQuery.data, rememberEmails]);
	const emailData = useMemo(
		() =>
			emailQuery.data && {
				emails: withSeenEmails(
					emailQuery.data.emails,
					seenEmails,
					workConfig?.gmailAddress ?? null,
				),
			},
		[emailQuery.data, seenEmails, workConfig?.gmailAddress],
	);
	// A Proxy, not a spread: spreading reads every field, isFetching included,
	// and so re-rendered every caller of this hook on each mail fetch.
	const emails = new Proxy(emailQuery, {
		get: (target, key) =>
			key === "data" ? emailData : Reflect.get(target, key),
	}) as Omit<typeof emailQuery, "data"> & { data: typeof emailData };

	const clickup = electronTrpc.work.myClickupTasks.useQuery(undefined, {
		enabled: workConfig?.hasClickup === true,
		refetchInterval: 120_000,
		staleTime: 120_000,
		refetchOnMount: false,
		placeholderData: (prev) => prev,
	});

	const airtable = electronTrpc.work.airtableRecords.useQuery(undefined, {
		enabled: workConfig?.hasAirtable === true,
		refetchInterval: 120_000,
		staleTime: 120_000,
		refetchOnMount: false,
		placeholderData: (prev) => prev,
	});

	// Determ's scroll endpoint allows 100 calls a minute, so a slower poll.
	const determ = electronTrpc.work.determMentions.useQuery(undefined, {
		enabled: workConfig?.hasDeterm === true,
		refetchInterval: 300_000,
		staleTime: 300_000,
		refetchOnMount: false,
		placeholderData: (prev) => prev,
	});

	// The calendar's whole .ics, which can run to megabytes, so slower than the
	// other feeds. Each poll also clears the meetings that have ended since.
	const meetings = electronTrpc.work.myMeetings.useQuery(undefined, {
		enabled: workConfig?.hasCalendar === true,
		refetchInterval: 300_000,
		staleTime: 300_000,
		refetchOnMount: false,
		placeholderData: (prev) => prev,
	});

	const drive = electronTrpc.work.myDriveFiles.useQuery(undefined, {
		enabled: workConfig?.hasDrive === true,
		refetchInterval: 300_000,
		staleTime: 300_000,
		refetchOnMount: false,
		placeholderData: (prev) => prev,
	});

	// Rows of whichever Notion database is picked in the Tasks view. No pick
	// (or no token) means no query - the view says so instead.
	const { data: notionConfig } = electronTrpc.notion.getConfig.useQuery();
	const notionDatabaseId = notionConfig?.defaultDatabaseId ?? "";
	// Comment threads that @-mention me ride along as rows, database or not.
	const notionMentions = notionConfig?.includeMentions === true;
	const notionEnabled = notionDatabaseId.length > 0 || notionMentions;
	const notion = electronTrpc.notion.queryDatabase.useQuery(
		{ databaseId: notionDatabaseId, mentions: notionMentions },
		{
			enabled: notionEnabled,
			refetchInterval: 120_000,
			staleTime: 120_000,
			refetchOnMount: false,
			placeholderData: (prev) => prev,
		},
	);

	// A query result its caller never reads re-renders that caller on every
	// fetch (TanStack tracks what's read, and nothing read means everything).
	// Reading `data` here keeps a caller that ignores a feed off its polls.
	for (const feed of [
		jira,
		pulls,
		reactions,
		clickup,
		meetings,
		notion,
		airtable,
		determ,
		drive,
	])
		void feed.data;

	const named = [
		["Slack", reactions],
		["Jira", jira],
		["GitHub", pulls],
		["Notion", notion],
		["Gmail", emails],
		["ClickUp", clickup],
		["Calendar", meetings],
		["Airtable", airtable],
		["Determ", determ],
		["Drive", drive],
	] as const;

	return {
		workConfig,
		reactions,
		jira,
		pulls,
		notion,
		emails,
		clickup,
		meetings,
		airtable,
		determ,
		drive,
		notionConfig,
		notionDatabaseId,
		notionMentions,
		// A getter, so only the callers that show the sync spinner subscribe to
		// every feed's fetch start and stop - the board reads this hook too.
		// Which feeds are still fetching, by name: the Sync button says what it
		// waits on, since one slow feed (Slack waiting out a rate limit, say)
		// held it on a bare "syncing…" for minutes.
		get syncingFeeds() {
			return named.filter(([, feed]) => feed.isFetching).map(([name]) => name);
		},
		/** The feeds on their first fetch, with no rows to show yet. */
		get loadingFeeds() {
			return named.filter(([, feed]) => feed.isLoading).map(([name]) => name);
		},
		// refetch() ignores `enabled` (TanStack v5 fetches on an explicit call
		// either way), so syncing a source that was never signed in runs it
		// anyway and answers "Jira isn't connected" - an error raised by a feed
		// deliberately switched off. Sync only what's configured.
		syncAll: () =>
			Promise.all([
				reactions.refetch(),
				workConfig?.hasJira === true ? jira.refetch() : null,
				workConfig?.hasGithub === true ? pulls.refetch() : null,
				notionEnabled ? notion.refetch() : null,
				workConfig?.hasGmail === true ? emails.refetch() : null,
				workConfig?.hasClickup === true ? clickup.refetch() : null,
				workConfig?.hasCalendar === true ? meetings.refetch() : null,
				workConfig?.hasAirtable === true ? airtable.refetch() : null,
				workConfig?.hasDeterm === true ? determ.refetch() : null,
				workConfig?.hasDrive === true ? drive.refetch() : null,
			]),
		// The phone's look at Tasks: the feeds it lists, each fetched only when
		// its last answer is older than `maxAgeMs` (the poll's two minutes; 0
		// for the phone's refresh button). A hidden window's polls are paused,
		// so without this the phone listed what the Mac knew when it was last
		// looked at. Into the same cache every view reads.
		syncStale: async (maxAgeMs = POLL_MS) => {
			if (!lookFetches(lastLook, Date.now(), maxAgeMs)) return;
			lastLook = Date.now();
			const staleTime = { staleTime: maxAgeMs };
			await Promise.allSettled([
				utils.slack.reactions.fetch(undefined, staleTime),
				workConfig?.hasJira === true
					? utils.work.myJiraIssues.fetch({}, staleTime)
					: null,
				workConfig?.hasGithub === true
					? utils.work.myPullRequests.fetch(undefined, staleTime)
					: null,
				notionEnabled
					? utils.notion.queryDatabase.fetch(
							{ databaseId: notionDatabaseId, mentions: notionMentions },
							staleTime,
						)
					: null,
			]);
		},
	};
}

/**
 * Change the queue emoji, or with `launch` the auto-start one. The new name
 * shows at once: the refetch behind it is a full Slack sync, and until it
 * lands the old emoji read as "the edit didn't take".
 */
export function useSetSlackReaction() {
	const utils = electronTrpc.useUtils();
	return electronTrpc.slack.setReaction.useMutation({
		onMutate: ({ name, launch }) =>
			utils.slack.reactions.setData(undefined, (prev) =>
				prev
					? { ...prev, [launch ? "launchReaction" : "reaction"]: name }
					: prev,
			),
		onSettled: () => void utils.slack.reactions.invalidate(),
		onError: (error) => toast.error(error.message),
	});
}

/**
 * Slack's Odin-only Done. The row flips in the cache at once: the refetch
 * behind it is a full Slack sync, which held the row on screen for minutes.
 */
export function useSetSlackDone() {
	const utils = electronTrpc.useUtils();
	return electronTrpc.slack.setDone.useMutation({
		onMutate: ({ id, done }) =>
			utils.slack.reactions.setData(undefined, (prev) =>
				prev
					? {
							...prev,
							rows: prev.rows.map((row) =>
								row.id === id
									? {
											...row,
											done,
											// Undone falls back to Not started until the sync says otherwise.
											status: done
												? ("Done" as const)
												: ("Not started" as const),
										}
									: row,
							),
						}
					: prev,
			),
		onSettled: () => void utils.slack.reactions.invalidate(),
		onError: (error) => toast.error(error.message),
	});
}
