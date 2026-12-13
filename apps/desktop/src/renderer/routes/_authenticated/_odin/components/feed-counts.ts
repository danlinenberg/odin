import {
	LuCalendarDays,
	LuCircleCheck,
	LuClipboardCheck,
	LuFileText,
	LuGitPullRequest,
	LuInbox,
	LuRadar,
} from "react-icons/lu";
import {
	SiAirtable,
	SiClickup,
	SiGmail,
	SiGoogledrive,
	SiJira,
	SiNotion,
	SiSlack,
} from "react-icons/si";
import type { Provider } from "renderer/components/ConnectProvider/ConnectProvider";

/**
 * The task feeds, in tab order. One rail entry opens them; the strip in each
 * view's header switches between them - they're all "things to do", so they
 * read as one place with sources rather than an icon each.
 */
export const FEED_TABS = [
	{ to: "/all", label: "All", Icon: LuInbox },
	{ to: "/my-tasks", label: "Tasks", Icon: LuClipboardCheck },
	{ to: "/docs", label: "Library", Icon: LuFileText },
	// Finished tasks: every session Odin launched, to search, read and resume.
	{ to: "/sessions", label: "Done", Icon: LuCircleCheck },
	{ to: "/reactions", label: "Slack", Icon: SiSlack, provider: "slack" },
	{ to: "/jira", label: "Jira", Icon: SiJira, provider: "jira" },
	{ to: "/prs", label: "GitHub", Icon: LuGitPullRequest, provider: "github" },
	{ to: "/notion", label: "Notion", Icon: SiNotion, provider: "notion" },
	{ to: "/email", label: "Email", Icon: SiGmail, provider: "gmail" },
	{ to: "/clickup", label: "ClickUp", Icon: SiClickup, provider: "clickup" },
	{
		to: "/calendar",
		label: "Calendar",
		Icon: LuCalendarDays,
		provider: "calendar",
	},
	// Few people use these two, so their tabs only show once connected.
	{
		to: "/airtable",
		label: "Airtable",
		Icon: SiAirtable,
		provider: "airtable",
		onlyConnected: true,
	},
	{
		to: "/determ",
		label: "Determ",
		Icon: LuRadar,
		provider: "determ",
		onlyConnected: true,
	},
	{ to: "/drive", label: "Drive", Icon: SiGoogledrive, provider: "gmail" },
] as const satisfies readonly {
	to: string;
	label: string;
	Icon: unknown;
	provider?: Provider;
	onlyConnected?: boolean;
}[];

export type FeedPath = (typeof FEED_TABS)[number]["to"];

/** Every Settings → Connections provider has its tab here: a new one fails the build until it gets one. */
type ProviderWithoutTab = Exclude<
	Provider,
	Extract<(typeof FEED_TABS)[number], { provider: string }>["provider"]
>;
export const EVERY_PROVIDER_HAS_A_TAB: [ProviderWithoutTab] extends [never]
	? true
	: ProviderWithoutTab = true;

export { isBot } from "./is-bot";

import { isBot } from "./is-bot";

/**
 * The badge on each tab: what's actually waiting on you, not how many rows the
 * feed holds. Slack counts only un-started messages, and PRs drop the bots the
 * PR view itself hides by default - otherwise a renovate spree reads as work.
 */
export function feedCounts(input: {
	tasks: number;
	slack: { status: string }[];
	jira: unknown[];
	pulls: { author: string; kind?: string }[];
	notion: unknown[];
	emails?: unknown[];
	clickup?: unknown[];
	meetings?: unknown[];
	airtable?: unknown[];
	determ?: unknown[];
	drive?: unknown[];
	docs?: number;
}): Record<FeedPath, number> {
	const sources = {
		"/my-tasks": input.tasks,
		"/reactions": input.slack.filter((row) => row.status === "Not started")
			.length,
		"/jira": input.jira.length,
		"/prs": input.pulls.filter((pull) => !isBot(pull.author)).length,
		"/notion": input.notion.length,
		"/email": input.emails?.length ?? 0,
		"/clickup": input.clickup?.length ?? 0,
		"/calendar": input.meetings?.length ?? 0,
		"/airtable": input.airtable?.length ?? 0,
		"/determ": input.determ?.length ?? 0,
		"/drive": input.drive?.length ?? 0,
	};
	// All is the sum of the others, not a count of its own - otherwise the strip
	// would be disagreeing with itself. Less your own PRs, which All leaves out.
	const mine = input.pulls.filter(
		(pull) => pull.kind === "mine" && !isBot(pull.author),
	).length;
	return {
		...sources,
		"/all": Object.values(sources).reduce((total, n) => total + n, 0) - mine,
		// Shown on its tab, but kept out of All: a doc is reading, not work.
		"/docs": input.docs ?? 0,
		// History, not work: no badge.
		"/sessions": 0,
	};
}

/** Why a source tab is marked: never signed in, or signed in and failing. */
export type FeedIssue = "off" | "error";

/**
 * Which source tabs to mark, and why. A present token is not a working one -
 * a revoked GitHub token leaves the feed erroring with a full account behind
 * it, and an empty tab with no mark reads as "nothing to do" either way.
 *
 * Only a definite no counts for "off": while a config query is still loading
 * the answer is `undefined`, and a dot that flashes on every launch is worse
 * than one that arrives a moment late. All and Tasks are local, so they're
 * never passed in.
 */
export function feedIssues(
	sources: Partial<Record<FeedPath, { connected?: boolean; failed?: boolean }>>,
): Partial<Record<FeedPath, FeedIssue>> {
	const marks: Partial<Record<FeedPath, FeedIssue>> = {};
	for (const [path, source] of Object.entries(sources)) {
		const issue: FeedIssue | undefined =
			source.connected === false ? "off" : source.failed ? "error" : undefined;
		if (issue) marks[path as FeedPath] = issue;
	}
	return marks;
}
