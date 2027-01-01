/**
 * "What is this session about, and where is it at?" - derived from Claude's own
 * transcript, which is the only honest record. The card title is whatever was
 * typed at launch and the terminal is a wall of live chatter; neither tells you
 * what you walked in on.
 */

export interface BriefMessage {
	role: "user" | "assistant";
	text: string;
	at: string | null;
	/** PR urls `gh pr create` printed: this session opened them. */
	opened?: boolean;
	/** Branches the session pushed in this turn. */
	pushed?: string[];
}

export interface SessionBrief {
	/** Your latest instruction, when the session has moved past the opening ask. */
	lastAsk: string | null;
	/** What the agent last said with something in it - the de-facto status. */
	latest: string | null;
	/** Prose turns (yours + Claude's); tool calls never counted. */
	turns: number;
	/** Timestamp of the last turn, ISO, when the transcript recorded one. */
	at: string | null;
}

/** Below this an assistant turn is an acknowledgement, not a status report. */
const SUBSTANTIVE = 80;

/**
 * Resume used to launch the agent with the literal prompt "continue", so in
 * older transcripts the newest turn is that - which says nothing about what
 * you asked for. Your real last instruction is the one before it.
 */
const RESUME_STUB = /^\s*continue\.?\s*$/i;

export function sessionBrief(messages: BriefMessage[]): SessionBrief {
	const users = messages.filter(
		(message) => message.role === "user" && !RESUME_STUB.test(message.text),
	);
	const assistants = messages.filter((message) => message.role === "assistant");
	// "Ok." / "Done." is the reply, but the report is the turn before it - walk
	// back to the last one that actually says something.
	const latest =
		[...assistants].reverse().find((m) => m.text.length >= SUBSTANTIVE) ??
		assistants[assistants.length - 1];
	return {
		lastAsk: users.length > 1 ? (users[users.length - 1]?.text ?? null) : null,
		latest: latest?.text ?? null,
		turns: messages.length,
		at: messages[messages.length - 1]?.at ?? null,
	};
}

/** Claude's transcript directory for a cwd: every "/" and "." becomes "-". */
export function projectSlug(cwd: string): string {
	return cwd.replace(/[/.]/g, "-");
}

export interface PullRequestLink {
	url: string;
	repo: string;
	number: number;
}

// Trailing ")" and "." are markdown and prose, never part of the URL.
const PR_URL =
	/https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)\/pull\/(\d+)(?![\w-])/g;

/**
 * Pull requests this session produced, most recent first. Read straight out of
 * the conversation - a session that opened a PR always ends up printing its URL,
 * and that link is the first thing you want when you come back to it.
 *
 * Most recent first because a long-running session can open a dozen (one deploy
 * session had 15), and the one you want is the one it just made.
 *
 * Claude's turns only. A PR you paste in yourself is the session's *input* -
 * "run it on this pr" - not its output, and listing it as one of the session's
 * PRs is a lie. Anything the session opened it also announces, so nothing real
 * is lost; a PR you quoted that it worked on gets echoed back and still shows.
 */
export function pullRequests(messages: BriefMessage[]): PullRequestLink[] {
	const found = new Map<string, PullRequestLink>();
	for (const message of messages) {
		if (message.role !== "assistant") continue;
		for (const [repo, number] of prMatches(message)) {
			const url = `https://github.com/${repo}/pull/${number}`;
			// Keyed by url: the same PR is quoted many times in a session. First
			// mention wins, so a PR keeps the position where it was opened.
			if (!found.has(url))
				found.set(url, { url, repo, number: Number(number) });
		}
	}
	return [...found.values()].reverse();
}

/**
 * Each message's PR url matches, kept per message object. The board runs
 * pullRequests over every card's transcript several times per render; the
 * transcript's message objects stay the same between polls, so the regex runs
 * once per message instead of once per call. Keyed on the text too, in case
 * a message object is ever reused with new text.
 */
const prMatchCache = new WeakMap<
	BriefMessage,
	{ text: string; matches: [string, string][] }
>();

function prMatches(message: BriefMessage): [string, string][] {
	const hit = prMatchCache.get(message);
	if (hit && hit.text === message.text) return hit.matches;
	const matches = [...message.text.matchAll(PR_URL)].map(
		([, repo, number]) => [repo, number] as [string, string],
	);
	prMatchCache.set(message, { text: message.text, matches });
	return matches;
}

/**
 * A PR's line in the brief: its title, once GitHub has sent it. A session that
 * matches a dozen requests to PRs left a column of "odin #873, odin #880" that
 * said nothing until you hovered each one.
 */
export function prLabel(
	pr: Pick<PullRequestLink, "repo" | "number">,
	title?: string | null,
): string {
	return title
		? `#${pr.number} ${title}`
		: `${pr.repo.split("/").pop()} #${pr.number}`;
}

/**
 * PRs split by repo, each repo where its newest PR sits. A session that works
 * across repos (a skill repo and the app it drives) mixed "#55" and "#893" in
 * one list, and the title alone doesn't say which repo a PR is in.
 */
export function byRepo<T extends Pick<PullRequestLink, "repo">>(
	prs: T[],
): [repo: string, prs: T[]][] {
	const groups = new Map<string, T[]>();
	for (const pr of prs)
		groups.set(pr.repo, [...(groups.get(pr.repo) ?? []), pr]);
	return [...groups];
}

/** "owner/repo" of a PR url, so a PR you added sits under its own repo. */
export function prRepo(url: string): string {
	return /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/\d+/.exec(url)?.[1] ?? "";
}

export interface NotionPageLink {
	url: string;
	/** The 32-hex page id: the same page linked by slug and by /p/ is one page. */
	id: string;
	/** Recovered from the URL slug; a bare /p/<id> link carries none. */
	title: string | null;
}

// Every Notion host. ")" is excluded so a markdown [label](url) ends at the url.
const NOTION_URL =
	/https:\/\/(?:(?:www\.)?notion\.so|app\.notion\.com|[\w-]+\.notion\.site)\/[^\s)]+/g;
const NOTION_ID = /[0-9a-f]{32}/;

/** "…/Spot-Instances-…-<id>" - Notion puts the page title in the path. */
function notionTitle(url: string, id: string): string | null {
	const slug = url
		.split("?")[0]
		?.split("/")
		.pop()
		?.replace(new RegExp(`-?${id}$`), "");
	return slug
		? decodeURIComponent(slug).replace(/-+/g, " ").trim() || null
		: null;
}

/**
 * The one Notion page this session produced - pullRequests for the sessions
 * whose deliverable is a document rather than a diff. Those sessions were
 * leaving the brief with no link at all: a card that shipped code got a PR
 * pill, a card that shipped a page got nothing.
 *
 * One page, not a list. A session that reads a Notion database quotes a url
 * per row, and rows come back as bare /p/<id> with no slug - so the brief was
 * rendering a dozen identical "Notion page" lines, which is worse than none.
 *
 * The newest turn that links a page decides, and within it the first page it
 * links: a closing report leads with what it made, and the pages it names
 * after that are references. Ranking pages by their first mention anywhere let
 * a reference in the report outrank a deliverable linked once before it.
 *
 * Keyed by page id, because the same page comes out as /p/<id> in one turn and
 * as a slug url in the next; the slug url wins, since it carries the title.
 */
export function notionPage(messages: BriefMessage[]): NotionPageLink | null {
	const found = new Map<string, NotionPageLink>();
	let lead: string | undefined;
	for (const message of messages.filter((m) => m.role === "assistant")) {
		let first: string | undefined;
		for (const match of message.text.match(NOTION_URL) ?? []) {
			const url = match.replace(/[).,]+$/, "");
			const id = NOTION_ID.exec(url)?.[0];
			// A workspace root or search url carries no page id - nothing to reopen.
			if (!id) continue;
			first ??= id;
			if (!found.get(id)?.title)
				found.set(id, { url, id, title: notionTitle(url, id) });
		}
		lead = first ?? lead;
	}
	return (lead && found.get(lead)) || null;
}

// claude.ai/artifact/<id> and claude.ai/code/artifact/<uuid>.
const ARTIFACT_URL = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[\w-]+/g;

/**
 * The artifacts this session published - its deliverables when they're pages
 * rather than a diff or a doc. Newest first, each once: a session republishes
 * the same url as it iterates, and a session often publishes several pages (a
 * dashboard, then a list of questions). Claude's turns only, like
 * pullRequests: one you pasted in is input.
 */
export function artifactLinks(messages: BriefMessage[]): string[] {
	const found: string[] = [];
	for (const message of messages.filter((m) => m.role === "assistant"))
		for (const url of message.text.match(ARTIFACT_URL) ?? []) {
			const seen = found.indexOf(url);
			if (seen !== -1) found.splice(seen, 1);
			found.push(url);
		}
	return found.reverse();
}

export interface JiraIssueLink {
	url: string;
	key: string;
}

const JIRA_URL =
	/https:\/\/([\w-]+\.atlassian\.net)\/browse\/([A-Z][A-Z0-9]+-\d+)/;

/**
 * The Jira issue this session is about: the first one linked anywhere in the
 * conversation, by you or the agent. A session launched from Slack has no
 * launch brief for sourceLink to read, so this is the only way its ticket
 * reaches the drawer. Rebuilt from the key so a pasted link's tracking query
 * (atlOrigin and the like) is dropped.
 */
export function jiraIssue(messages: BriefMessage[]): JiraIssueLink | null {
	for (const message of messages) {
		const match = JIRA_URL.exec(message.text);
		if (!match) continue;
		const [, host, key] = match;
		return { key, url: `https://${host}/browse/${key}` };
	}
	return null;
}

/** The issue key in a Jira browse link - "CRR-905" - or null. */
export function jiraKey(url: string): string | null {
	return JIRA_URL.exec(url)?.[2] ?? null;
}

/** A run of prose, and the link it names when it's a PR or ticket. */
export interface RefPart {
	text: string;
	url?: string;
}

// "acme-mcp #2", "terraform#1455", "PR #6670", "#12" - or a Jira key.
const REF = /\b([A-Z][A-Z0-9]+-\d+)\b|(?:\b([A-Za-z][\w.-]*)( ?))?#(\d+)\b/g;

/**
 * Split prose at the PRs and tickets it mentions, linking only ones this
 * session quoted - a bare "#2" means nothing on its own, the session's own
 * links say which #2. A repo name or "PR" in front joins the link.
 */
export function linkRefs(
	text: string,
	prs: PullRequestLink[],
	issue: JiraIssueLink | null,
): RefPart[] {
	const parts: RefPart[] = [];
	let last = 0;
	for (const match of text.matchAll(REF)) {
		const [whole, key, word, space, number] = match;
		const at = match.index ?? 0;
		let start = at;
		let url: string | undefined;
		if (key) url = issue?.key === key ? issue.url : undefined;
		else {
			const same = prs.filter((pr) => pr.number === Number(number));
			const repo =
				word &&
				same.find(
					(pr) =>
						pr.repo.split("/").pop()?.toLowerCase() === word.toLowerCase(),
				);
			if (repo || word?.toUpperCase() === "PR") url = (repo || same[0])?.url;
			// "Merge #12": the number is the link. "other-repo#12" names a PR this
			// session never quoted - leave it.
			else if (!word || (space && same.length === 1)) {
				url = same.length === 1 ? same[0].url : undefined;
				start = at + whole.indexOf("#");
			}
		}
		if (!url) continue;
		if (start > last) parts.push({ text: text.slice(last, start) });
		parts.push({ text: text.slice(start, at + whole.length), url });
		last = at + whole.length;
	}
	if (last < text.length) parts.push({ text: text.slice(last) });
	return parts;
}

// Trailing ")" / "." is markdown and prose. The query string carries thread_ts,
// which is what makes the link open the thread rather than the channel.
const SLACK_URL =
	/https:\/\/[\w-]+\.slack\.com\/archives\/[\w-]+\/p\d+(?:\?[\w=&.%-]+)?/;

/**
 * The Slack thread this session came from. Slack-sourced sessions open with
 * "This task comes from a Slack thread: <url>" (see buildThreadPrompt), so the
 * first Slack link in the transcript is the thread you were reacting to -
 * later ones are whatever the agent quoted while working.
 */
export function slackThread(messages: BriefMessage[]): string | null {
	for (const message of messages) {
		const found = SLACK_URL.exec(message.text)?.[0];
		if (found) return found.replace(/[).,]+$/, "");
	}
	return null;
}

const GMAIL_URL = /https:\/\/mail\.google\.com\/mail\/[^\s)>"]+/;

/**
 * The email this session is about: the launch row's link when it's a Gmail
 * one (the Notion feed mirrors email), else the first Gmail link in the
 * conversation.
 */
export function emailLink(
	launch: string | null | undefined,
	messages: BriefMessage[],
): string | null {
	const launched = sourceLink(launch)?.url;
	if (launched && linkKind(launched) === "email") return launched;
	for (const message of messages) {
		const found = GMAIL_URL.exec(message.text)?.[0];
		if (found) return found.replace(/[).,]+$/, "");
	}
	return null;
}

/**
 * When the conversation last moved, as epoch ms - the newest turn carrying a
 * timestamp. This is what a card's age badge should read: "in this status
 * since" is measured from the moment the board first saw the pane, so it
 * resets to "now" on every reload and reports minutes for a session that has
 * been sitting untouched for days.
 *
 * Walks back rather than taking the tail: older transcripts have turns with no
 * timestamp, and one of those at the end shouldn't blank the badge.
 */
export function lastMessageAt(messages: BriefMessage[]): number | null {
	for (let index = messages.length - 1; index >= 0; index--) {
		const at = messages[index]?.at;
		const ms = at ? Date.parse(at) : Number.NaN;
		if (!Number.isNaN(ms)) return ms;
	}
	return null;
}

/**
 * A card's age badge. Reads a real conversation timestamp, so unlike the old
 * "since the board noticed this pane" clock it routinely lands days out - a
 * session parked on Friday is the exact one you want to spot on Monday, and
 * "70h 30m" is not something anyone reads at a glance.
 */
export function elapsedLabel(
	since: number | undefined,
	now = Date.now(),
): string | null {
	if (!since) return null;
	const minutes = Math.round((now - since) / 60_000);
	if (minutes < 1) return "now";
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h ${minutes % 60}m`;
	return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

/**
 * When a 5-field cron expression (local time, the way CronCreate books it)
 * next fires after `from`, or null if it doesn't within the 7 days a
 * recurring job lives. Handles `*`, `a`, `a-b`, `a,b` and `/n` steps.
 */
export function nextCronFire(expr: string, from = Date.now()): number | null {
	const fields = expr.trim().split(/\s+/);
	if (fields.length !== 5) return null;
	const bounds: [number, number][] = [
		[0, 59],
		[0, 23],
		[1, 31],
		[1, 12],
		[0, 7],
	];
	const sets = fields.map((field, i) => {
		const [lo, hi] = bounds[i] as [number, number];
		const hits = new Set<number>();
		for (const part of field.split(",")) {
			const [range = "", step = "1"] = part.split("/");
			const [a, b] =
				range === "*"
					? [lo, hi]
					: range.includes("-")
						? range.split("-").map(Number)
						: [Number(range), step === "1" ? Number(range) : hi];
			for (let v = a as number; v <= (b as number); v += Number(step) || 1)
				hits.add(v);
		}
		// Sunday is both 0 and 7.
		if (i === 4 && hits.has(7)) hits.add(0);
		return hits;
	});
	const [min, hour, dom, month, dow] = sets as Set<number>[];
	// Cron's quirk: a restricted day-of-month and day-of-week match either.
	const domAny = fields[2] === "*";
	const dowAny = fields[4] === "*";
	const t = new Date(from);
	t.setSeconds(0, 0);
	for (let i = 0; i < 7 * 24 * 60; i++) {
		t.setMinutes(t.getMinutes() + 1);
		const dayHit =
			domAny || dowAny
				? (domAny || dom?.has(t.getDate())) && (dowAny || dow?.has(t.getDay()))
				: dom?.has(t.getDate()) || dow?.has(t.getDay());
		if (
			dayHit &&
			month?.has(t.getMonth() + 1) &&
			hour?.has(t.getHours()) &&
			min?.has(t.getMinutes())
		)
			return t.getTime();
	}
	return null;
}

/**
 * The row a session was launched from. Jira and PR rows persist `title\nurl`
 * as the pane's launch brief, so the first link in it is the ticket (or pull
 * request) the session exists to work on - and it was being stored and never
 * shown, which left a card titled "CRR-862: …" with no way to open CRR-862.
 *
 * Host parsed by hand rather than `new URL`: a throw here is a blank drawer.
 */
export function sourceLink(
	brief: string | null | undefined,
): { url: string; label: string } | null {
	// Trailing ")" / "." is prose, same as the PR and Slack patterns above.
	// Only a host with a domain name: a brief can quote a command, and its
	// http://127.0.0.1:$PORT is not where the session came from.
	const url = brief
		?.match(/https?:\/\/(?:[\w-]+\.)+[a-z]{2,}\S*/i)?.[0]
		.replace(/[).,]+$/, "");
	if (!url) return null;
	// An issue key is what people call the thing; anything else gets its host.
	const key = url.match(/\/browse\/([A-Z][A-Z0-9]*-\d+)/)?.[1];
	return {
		url,
		label: key ?? url.replace(/^https?:\/\/(www\.)?/, "").split("/")[0],
	};
}

/** The PR a session was launched on, when its launch brief is a PR row. */
export function launchPullRequest(
	brief: string | null | undefined,
): PullRequestLink | null {
	const url = sourceLink(brief)?.url ?? "";
	return pullRequests([{ role: "assistant", text: url, at: null }])[0] ?? null;
}

/** The Slack message a session was launched on, when its launch brief is a Slack row. */
export function launchSlackLink(
	brief: string | null | undefined,
): string | null {
	const url = sourceLink(brief)?.url;
	return url && linkKind(url) === "slack" ? url : null;
}

/**
 * The PR urls a message lists. A session launched on a message that lists
 * PRs - a builder's "In review" post - is about those PRs, the same way a
 * session launched on a PR row is about that PR, whoever opened them.
 */
export function listedPullRequests(
	text: string | null | undefined,
): Set<string> {
	return new Set(
		pullRequests([{ role: "assistant", text: text ?? "", at: null }]).map(
			(pr) => pr.url,
		),
	);
}

/**
 * The PR urls your own turns name. A task that hands the session a bot's PRs
 * ("merge these: …/pull/12") is about them as much as one launched on a PR
 * row, though GitHub says someone else wrote them.
 */
export function askedPullRequests(messages: BriefMessage[]): Set<string> {
	return listedPullRequests(
		messages
			.filter((m) => m.role === "user")
			.map((m) => m.text)
			.join("\n"),
	);
}

/**
 * The PR urls Claude's ACTION ITEMS name. A teammate's PR the session hands
 * you to merge or approve is part of its work, though it never opened or
 * pushed to it: the brief dropped it as one it only linked.
 */
export function actionItemPullRequests(messages: BriefMessage[]): Set<string> {
	return listedPullRequests(
		messages
			.filter((m) => m.role === "assistant")
			.map((m) => {
				const at = m.text.toUpperCase().lastIndexOf("ACTION ITEMS");
				return at < 0 ? "" : m.text.slice(at);
			})
			.join("\n"),
	);
}

/**
 * The PRs "Ping me" waits on for approval: every PR the session's brief
 * lists. That is the one it launched on, every one it printed across the
 * whole session (`links`; `messages` is only the tail), and the ones you
 * attached to the brief yourself.
 */
export function watchedPullRequests(
	launch: string | null | undefined,
	transcript:
		| { messages: BriefMessage[]; links?: BriefMessage[] }
		| null
		| undefined,
	attached: (string | { url: string; name?: string })[] = [],
): PullRequestLink[] {
	const printed = transcript
		? pullRequests(transcript.links ?? transcript.messages)
		: [];
	const yours = pullRequests(
		attached.map((link) => ({
			role: "assistant",
			text: typeof link === "string" ? link : link.url,
			at: null,
		})),
	);
	const all = [launchPullRequest(launch), ...printed, ...yours].flatMap((pr) =>
		pr ? [pr] : [],
	);
	return [...new Map(all.map((pr) => [pr.url, pr])).values()];
}

/**
 * The PR a session was launched to review - buildReviewPrompt's opener - not
 * one of mine. Null for any other session.
 */
export function reviewedPullRequest(
	brief: string | null | undefined,
	messages: BriefMessage[],
): PullRequestLink | null {
	const launched = launchPullRequest(brief);
	const opener = messages.find((message) => message.role === "user");
	return launched && opener?.text.includes("Review this pull request:")
		? launched
		: null;
}

const GOOGLE_FILE: Record<string, string> = {
	document: "Google Doc",
	spreadsheets: "Google Sheet",
	presentation: "Google Slides",
	forms: "Google Form",
};

/**
 * What a link you attached to the brief yourself is called: an issue key, a
 * PR number, a Notion title, "Slack thread", "Google Sheet" - else its host,
 * so a raw url never has to be read to know where it goes.
 */
export function linkLabel(url: string): string {
	if (url.startsWith("file:")) return "File";
	const google = url.match(
		/docs\.google\.com\/(document|spreadsheets|presentation|forms)\//,
	)?.[1];
	if (google) return GOOGLE_FILE[google] ?? "Google Doc";
	const pr = url.match(/github\.com\/[\w.-]+\/([\w.-]+)\/pull\/(\d+)/);
	if (pr) return `${pr[1]} #${pr[2]}`;
	if (/\.slack\.com\/archives\/[\w-]+\/p\d+/.test(url)) return "Slack thread";
	if (/\.slack\.com\/archives\//.test(url)) return "Slack channel";
	const notionId = /notion\.(?:so|com|site)\//.test(url)
		? NOTION_ID.exec(url)?.[0]
		: undefined;
	if (notionId) return notionTitle(url, notionId) ?? "Notion page";
	if (/claude\.ai\/(?:code\/)?artifact\//.test(url)) return "Artifact";
	if (/mail\.google\.com\/mail\//.test(url)) return "Email";
	return sourceLink(url)?.label ?? url;
}

/** A dropped file's path as a file:/// link, with any # or ? kept in the path. */
export function fileUrl(path: string): string {
	const slashed = path.replace(/\\/g, "/");
	return `file://${slashed.startsWith("/") ? "" : "/"}${encodeURI(slashed)
		.replace(/#/g, "%23")
		.replace(/\?/g, "%3F")}`;
}

/**
 * What you typed into "My links": every url in it, and - when there's one -
 * whatever else you wrote as its name. "https://…/p123 deploy rollback" is a
 * link called "deploy rollback".
 */
export function parseLinks(input: string): { url: string; name?: string }[] {
	const urls = (input.match(/https?:\/\/\S+/g) ?? []).map((url) =>
		url.replace(/[).,]+$/, ""),
	);
	const name = input
		.replace(/https?:\/\/\S+/g, "")
		.replace(/\s+/g, " ")
		.replace(/^[\s:–\u2014-]+|[\s:–\u2014-]+$/g, "");
	if (urls.length === 1 && name) return [{ url: urls[0], name }];
	return urls.map((url) => ({ url }));
}

export type LinkKind =
	| "jira"
	| "slack"
	| "pr"
	| "notion"
	| "artifact"
	| "email"
	| "other";

/** Which brief section a link you added belongs in. */
export function linkKind(url: string): LinkKind {
	if (/\.atlassian\.net\/browse\//.test(url)) return "jira";
	if (/\.slack\.com\/archives\//.test(url)) return "slack";
	if (/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/.test(url)) return "pr";
	if (/notion\.(?:so|com|site)\//.test(url)) return "notion";
	if (/claude\.ai\/(?:code\/)?artifact\//.test(url)) return "artifact";
	if (/mail\.google\.com\/mail\//.test(url)) return "email";
	return "other";
}

/**
 * The Slack message a session was launched from, as Odin quoted it in the
 * opening prompt (see buildThreadPrompt) - the hover's fallback when Slack
 * won't hand the message over itself.
 */
export function postedMessage(
	messages: BriefMessage[],
	url: string,
): string | null {
	const prompt = messages.find(
		(message) =>
			message.role === "user" &&
			message.text.includes(`comes from a Slack thread: ${url}`),
	);
	return (
		prompt?.text
			.split(/\n\s*What was posted there:\s*\n/)[1]
			?.split(/\n\s*PHASE 1 /)[0]
			?.trim() || null
	);
}

export interface LinkContext {
	/** The label the session gave the link - `[label](url)`. */
	title: string | null;
	/** The line the link sat on, as prose. */
	summary: string | null;
}

const MD_LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g;

/**
 * What the session said a link is, for the brief's hover: the label it gave
 * it and the sentence it sat in, from the first of Claude's turns that quotes
 * it (yours when Claude never did). The first mention is the introduction -
 * "Here's the draft Gantt: <url>" - and later ones are updates to it, "live at
 * the same link". A bare url, or "Artifact: <url>", says nothing, so the
 * search goes on to the next one. A Notion page is matched by id - one turn
 * quotes /p/<id>, the next the slug url.
 */
export function linkContext(
	messages: BriefMessage[],
	url: string,
): LinkContext | null {
	const key = (linkKind(url) === "notion" && NOTION_ID.exec(url)?.[0]) || url;
	for (const role of ["assistant", "user"])
		for (const message of messages) {
			if (message.role !== role) continue;
			for (const line of message.text.split("\n")) {
				if (!line.includes(key)) continue;
				// A table row's cells all describe the link; prose only the
				// sentence holding it.
				const row = line.trimStart().startsWith("|");
				const sentence = row
					? line
					: (line
							.split(/(?<=[.!?][*_"')]*)\s+/)
							.find((part) => part.includes(key)) ?? line);
				const title =
					[...sentence.matchAll(MD_LINK)].find(([, , href]) =>
						href?.includes(key),
					)?.[1] ?? null;
				const prose = sentence
					.replace(MD_LINK, "$1")
					.replace(/https?:\/\/\S+/g, "")
					.replace(/^\s*(?:[-*>#]+|\d+[.)])\s+/, "")
					.replace(/[*`]/g, "")
					.split("|")
					.map((cell) => cell.trim())
					.filter(Boolean)
					.join(" · ")
					.replace(/\s+/g, " ")
					.replace(/^[\s:·,–\u2014-]+|[\s:·,(–\u2014-]+$/g, "");
				// A table row leads with the link; the cells after it are the news.
				const rest =
					row && title && prose.startsWith(title)
						? prose.slice(title.length).replace(/^[\s:·,–\u2014-]+/, "")
						: prose;
				const words = rest
					.split(" ")
					.filter((word) => /[\p{L}\p{N}]/u.test(word));
				const summary =
					words.length < 3
						? null
						: rest.length > 300
							? `${rest.slice(0, 300).trimEnd()}…`
							: rest;
				if (title || summary) return { title, summary };
			}
		}
	return null;
}

/**
 * The open ACTION ITEMS of the agent's newest turn - what you owe the session.
 * Only the last turn counts: an older turn's list was already answered or
 * superseded. "ACTION ITEMS: none" and a turn without the section give [].
 */
export function actionItems(messages: BriefMessage[]): string[] {
	const last = withActionItemsHeading(
		messages.findLast((m) => m.role === "assistant")?.text ?? "",
	);
	const at = last.toUpperCase().lastIndexOf("ACTION ITEMS");
	if (at < 0) return [];
	return actionItemLines(last.slice(at + "ACTION ITEMS".length));
}

/**
 * A reply that ends on a choice ("Decision for you: ... [A | B | C]") but has
 * no ACTION ITEMS line: Claude still asked you something, so its last
 * paragraph is read as the one item. Anything else comes back unchanged.
 */
/**
 * An ACTION ITEMS heading line: "ACTION ITEMS" in capitals, or "Action items"
 * in any case only when a colon or the line's end follows ("## Action items",
 * "Action items: none"). A sentence that opens with the words ("Action items
 * that your rules forbid now have a button") is not one.
 */
export const ACTION_ITEMS_HEADING =
	/^[#>*_\s]*(?:ACTION ITEMS\b|[Aa]ction [Ii]tems(?=[*_]*\s*(?::|$)))[*_:\s]*(.*)$/gm;

/** The last ACTION ITEMS heading in `text`: the reply's own, not one quoted above it. */
export function actionItemsHeading(text: string): RegExpExecArray | undefined {
	return [...text.matchAll(ACTION_ITEMS_HEADING)].at(-1) as
		| RegExpExecArray
		| undefined;
}

export function withActionItemsHeading(text: string): string {
	if (actionItemsHeading(text)) return text;
	const trimmed = text.trimEnd();
	const at = trimmed.search(/\n\s*\n(?![\s\S]*\n\s*\n)/);
	const last = trimmed.slice(at < 0 ? 0 : at).trim();
	if (last.includes("```") || !/\[[^[\]]*\|[^[\]]*\]\W*$/.test(last))
		return text;
	const item = last.replace(/^[-*\d.)\s]+/, "").replace(/\s*\n\s*/g, " ");
	return `${trimmed.slice(0, at < 0 ? 0 : at)}\n\nACTION ITEMS\n1. ${item}`;
}

/** An ACTION ITEMS entry: its text, and the fenced code blocks written under it. */
export type ActionItemEntry = { text: string; fences: string[] };

/**
 * The numbered or bulleted lines of an ACTION ITEMS block. An item with
 * indented sub-items is a heading ("Still waiting:"), not an item: each
 * sub-item becomes one, carrying the heading so it reads alone. A fenced
 * block between items belongs to the item above it, and its lines are never
 * read as items.
 */
export function actionItemEntries(block: string): ActionItemEntry[] {
	const items: (ActionItemEntry & { heading: boolean; child: boolean })[] = [];
	let base = -1;
	let fence: string[] | null = null;
	for (const line of block.split("\n")) {
		if (/^\s*(```|~~~)/.test(line)) {
			if (!fence) {
				fence = [line];
				continue;
			}
			fence.push(line);
			items.at(-1)?.fences.push(fence.join("\n"));
			fence = null;
			continue;
		}
		if (fence) {
			fence.push(line);
			continue;
		}
		const m = line.match(/^(\s*)(?:\d+[.)]|[-*])\s+(.+)/);
		if (!m?.[2]) continue;
		const indent = m[1]?.length ?? 0;
		const text = m[2].trim();
		const parent = items.findLast((i) => !i.child);
		if (base < 0 || indent <= base || !parent) {
			base = base < 0 ? indent : Math.min(base, indent);
			items.push({ text, fences: [], heading: false, child: false });
			continue;
		}
		parent.heading = true;
		items.push({
			text: `${parent.text} ${text}`,
			fences: [],
			heading: false,
			child: true,
		});
	}
	// "1. None for you" is a numbered "none": nothing to do, so no button.
	return items
		.filter((i) => !i.heading && !/^\W*none\b/i.test(i.text))
		.map(({ text, fences }) => ({ text, fences }));
}

/** The items of an ACTION ITEMS block as text; [] for "none". */
export function actionItemLines(block: string): string[] {
	return actionItemEntries(block).map((i) => i.text);
}

/**
 * The session's newest reply ends its turn with ACTION ITEMS and none of them
 * open ("ACTION ITEMS: none", "1. None right now"). It told you nothing is
 * left, so the card is Done, whatever the brief guessed.
 */
export function nothingLeft(messages: BriefMessage[]): boolean {
	const last = messages[messages.length - 1];
	if (last?.role !== "assistant") return false;
	const at = last.text.toUpperCase().lastIndexOf("ACTION ITEMS");
	return (
		at >= 0 &&
		/^[\W\d]*none\b/im.test(last.text.slice(at + "ACTION ITEMS".length)) &&
		actionItems(messages).length === 0
	);
}

/**
 * The session's newest reply opens with "DROPPED: <why>": it found the ask
 * already settled - fixed and announced, or answered by someone else - and
 * stopped there. The why, on its first line, or null.
 */
export function droppedReason(messages: BriefMessage[]): string | null {
	const last = messages[messages.length - 1];
	if (last?.role !== "assistant") return null;
	const match = /^[\s*_#>]*DROPPED[*_]*\s*:[*_]*[ \t]*(.+)/.exec(last.text);
	return match?.[1]?.replace(/[*_`]+/g, "").trim() || null;
}

// "Merge PR #12", "Review and merge #12", "Get repo#12 merged" - a merge is the
// whole item.
const MERGE_ITEM =
	/^(?:(?:review|approve)(?:,| and)\s+)?merge\b|^get\b.*\bmerged\b/i;

/**
 * The session is finished bar the click: every open action item is a merge.
 * A card in that state needs thirty seconds of you, not a read-through.
 */
export function onlyMergeLeft(messages: BriefMessage[]): boolean {
	const items = actionItems(messages);
	return items.length > 0 && items.every((item) => MERGE_ITEM.test(item));
}

// A look at work that already shipped. "Check why…", "Confirm I should…",
// restarts and "Open Settings and set X" stay open.
const LOOK_ITEMS = [
	// "Reload the Odin window (⌘R) and open the All feed", "Close the drawer".
	/^(?:press\s+)?(?:⌘R|cmd\+R)|^(?:hard[- ])?(?:reload|refresh)\b|^close\b.*\bdrawer\b/i,
	// "Check that the badge matches", "Confirm the row stays gone".
	/^(?:check|confirm) that\b|^confirm the\b/i,
	// "Open Insights and check the color", "Click Resume; confirm it opens".
	/^(?:open|reopen|go to|click|right-click|press|close|resume|type|search|switch|toggle|star|mark|add|pick|set|hover|resize|let|leave|start|glance at|look at)\b.*\b(?:check|confirm|see|try)\b/i,
];
const SEND_DRAFT =
	/^(?:send|post|paste|forward)\b(?!\s+me\b).*\b(?:reply|draft|message|note|comment|email|dm)\b/i;
// "Confirm the two channels should stay out" is a question.
const ASKS = /\bshould\b|\?\s*$/i;

/**
 * The session is finished: every open action item is a look at what shipped,
 * or sending a message it drafted for you. That card is Done, not Needs you -
 * the items still show in its brief.
 */
export function onlyLookLeft(messages: BriefMessage[]): boolean {
	const items = actionItems(messages);
	return (
		items.length > 0 &&
		items.every(
			(item) =>
				!ASKS.test(item) &&
				(SEND_DRAFT.test(item) || LOOK_ITEMS.some((re) => re.test(item))),
		)
	);
}

/**
 * The PRs the merge items are about: the ones they name ("#12", "…/pull/12"),
 * else the newest PR the session linked. Newest first, like pullRequests.
 */
export function mergeTargets(messages: BriefMessage[]): PullRequestLink[] {
	const items = actionItems(messages).join(" ");
	const prs = pullRequests(messages);
	const named = prs.filter((pr) =>
		new RegExp(`(?:#|/pull/)${pr.number}\\b`).test(items),
	);
	return named.length ? named : prs.slice(0, 1);
}

/**
 * The PRs mergeReady judges a session on.
 */
export function mergeCheckUrls(messages: BriefMessage[]): string[] {
	return pullRequests(messages)
		.slice(0, 20)
		.map((pr) => pr.url);
}

/**
 * Finished, bar a click: every PR of yours the session linked (a teammate's
 * isn't yours to merge) is approved with no red check and no merge conflict,
 * merged, or closed - and at least one is still open waiting on that
 * click. That card is Done, not Needs you, whatever else its action items say -
 * except a "(you only)" item that isn't the merge.
 * With all of them merged it takes a merge-only item list to say the same
 * thing; otherwise the items are what's left. Unknown state (gh can't see the
 * PR, not fetched yet) is not approved, and a reply after the items means you
 * already answered them.
 */
export type PrStates = Record<
	string,
	{
		state: string;
		approved?: boolean;
		failed?: string[];
		pending?: string[];
		mine?: boolean | null;
		conflicting?: boolean;
		base?: string | null;
		headRef?: string | null;
		headSha?: string | null;
	} | null
>;

/**
 * The PRs a session's brief lists, out of every one it quoted: none you hid,
 * and none someone else wrote that it only linked to - unless it is the
 * session's subject (`subject`: the PR it launched on, one its launch message
 * lists, one you asked about or added). Someone else's PR stays listed until
 * GitHub names its author, so the list doesn't flash empty. The session
 * brief and the Today card both list these, so they never disagree.
 */
export function briefPullRequests<T extends { url: string }>(
	prs: T[],
	states: PrStates | undefined,
	subject: Set<string>,
	hidden: string[] = [],
): T[] {
	return prs.filter(
		(pr) =>
			!hidden.includes(pr.url) &&
			(subject.has(pr.url) || states?.[pr.url]?.mine !== false),
	);
}

/**
 * A PR this session opened or pushed to is yours, whoever GitHub says wrote
 * it: an agent that opens it with a bot's token (a shared GitHub key) makes
 * the author the bot, and a PR another session opened, or one from an account
 * gh isn't signed in to here, read as a teammate's. Then CI and conflicts on
 * it never woke the session that was working on it.
 */
export function claimOpened<T extends PrStates | undefined>(
	messages: BriefMessage[],
	states: T,
): T {
	if (!states) return states;
	const opened = new Set(
		pullRequests(messages.filter((m) => m.opened)).map((pr) => pr.url),
	);
	const pushed = new Set(messages.flatMap((m) => m.pushed ?? []));
	const claimed = { ...states } as PrStates;
	for (const [url, pr] of Object.entries(claimed)) {
		if (pr && (opened.has(url) || (!!pr.headRef && pushed.has(pr.headRef))))
			claimed[url] = { ...pr, mine: true };
	}
	return claimed as T;
}

/**
 * How long until the brief asks GitHub again: a minute while one of your PRs is
 * open, or while one has no answer yet. A failed first look (offline, a used-up
 * quota) otherwise ended the polling, and its links stayed without a status.
 */
export function prPollMs(states: PrStates | undefined): number | false {
	const pending =
		!states ||
		Object.values(states).some(
			(pr) => !pr || (pr.state === "OPEN" && pr.mine !== false),
		);
	return pending && 60_000;
}

/**
 * The checks still running on your open PRs in these states, by name. A
 * session that stopped with CI in flight isn't finished or waiting on you -
 * it's waiting on CI - so its card stays in Working until this is empty. A
 * teammate's PR the session only linked doesn't count.
 */
export function ciRunning(states: PrStates): string[] {
	return Object.values(states).flatMap((pr) =>
		pr?.state === "OPEN" && pr.mine !== false ? (pr.pending ?? []) : [],
	);
}

/**
 * One line per open PR of yours that GitHub says conflicts with its base:
 * "PR #1293 has merge conflicts with main". A teammate's PR the session only
 * linked isn't its to fix.
 */
export function mergeConflicts(states: PrStates): string[] {
	return Object.entries(states).flatMap(([url, pr]) =>
		pr?.state === "OPEN" && pr.mine !== false && pr.conflicting
			? [
					`PR #${url.match(/\/pull\/(\d+)/)?.[1] ?? "?"} has merge conflicts with ${pr.base ?? "its base"}`,
				]
			: [],
	);
}

/** An open PR of yours that can't merge as it is. */
export interface PrBlocker {
	url: string;
	/** The checks that failed, by name. */
	failed: string[];
	conflicting: boolean;
	base: string | null;
	headSha: string | null;
}

/**
 * Your open PRs in these states that failed checks or conflict with their
 * base. A session's "merge it" item is stale while one is here.
 */
export function prBlockers(states: PrStates): PrBlocker[] {
	return Object.entries(states).flatMap(([url, pr]) =>
		pr?.state === "OPEN" &&
		pr.mine !== false &&
		(pr.failed?.length || pr.conflicting)
			? [
					{
						url,
						failed: pr.failed ?? [],
						conflicting: !!pr.conflicting,
						base: pr.base ?? null,
						headSha: pr.headSha ?? null,
					},
				]
			: [],
	);
}

/** "e2e failed - the schema is out of date, and it conflicts with main". */
export function blockerLine(blocker: PrBlocker, why?: string | null): string {
	const parts = [
		...(blocker.failed.length
			? [`${blocker.failed.join(", ")} failed${why ? ` - ${why}` : ""}`]
			: []),
		...(blocker.conflicting
			? [`it conflicts with ${blocker.base ?? "its base"}`]
			: []),
	];
	return parts.join(why ? ", and " : " and ");
}

/**
 * The blocker as an action item, ahead of the session's own: what stops the
 * PR and why. Its Do it sends the session the whole line.
 */
export function blockerItem(blocker: PrBlocker, why?: string | null): string {
	return `Fix ${blocker.url} before it can merge: ${blockerLine(blocker, why)}`;
}

/**
 * What the brief's Fix merge conflicts sends the session: bring the base in,
 * resolve keeping both sides, check, push. A merge, not a rebase, so the
 * push needs no force and the PR's review stays.
 */
export function fixConflictsMessage(url: string, base: string | null): string {
	const branch = base ?? "the base branch";
	return `${url} has merge conflicts with ${branch}. Fetch origin, merge origin/${base ?? "<base>"} into this PR's branch, and resolve each conflict keeping what both sides meant. Run the checks, commit the merge and push. Tell me which files conflicted and how you resolved them.`;
}

export function mergeReady(
	messages: BriefMessage[],
	states: PrStates,
): boolean {
	if (messages[messages.length - 1]?.role !== "assistant") return false;
	// A "(you only)" item that isn't the merge is work only you can do: not Done.
	if (
		actionItems(messages).some(
			(item) => /\(you only\)\W*$/i.test(item) && !MERGE_ITEM.test(item),
		)
	)
		return false;
	const prs = mergeCheckUrls(messages)
		.map((url) => states[url])
		.filter((pr) => pr?.mine !== false);
	if (
		!prs.length ||
		prs.some(
			(pr) =>
				!pr ||
				(pr.state === "OPEN" &&
					(pr.approved !== true || !!pr.failed?.length || !!pr.conflicting)),
		)
	)
		return false;
	return (
		prs.some((pr) => pr?.state === "OPEN") ||
		(onlyMergeLeft(messages) && prs.some((pr) => pr?.state === "MERGED"))
	);
}

/**
 * Dropped: none of your PRs the session linked is still open, and at least one
 * was closed without merging. Whatever its action items say, that work was
 * abandoned, so the card is Done and says why.
 */
export function prsDropped(
	messages: BriefMessage[],
	states: PrStates,
): boolean {
	const prs = mergeCheckUrls(messages)
		.map((url) => states[url])
		.filter((pr) => pr?.mine !== false);
	return (
		prs.length > 0 &&
		prs.every((pr) => !!pr && pr.state !== "OPEN") &&
		prs.some((pr) => pr?.state === "CLOSED")
	);
}

/**
 * A review whose PR merged or closed has nothing left to review, so whatever
 * its action items say, the card is Done. Returns that state, else null.
 */
export function reviewEnded(
	reviewed: PullRequestLink | null,
	states: PrStates,
): string | null {
	const pr = reviewed && states[reviewed.url];
	return pr && pr.state !== "OPEN" ? pr.state : null;
}

/**
 * The facts line's credential: what the session's requests run on, and the
 * hover that says what that means for the bill and the limits.
 */
export function credentialFacts(credential: {
	now: "plan" | "key";
	since: string | null;
}): { label: string; title: string } {
	const when = credential.since
		? new Date(credential.since).toLocaleString()
		: null;
	return credential.now === "plan"
		? {
				label: "on the Claude plan",
				title: `Requests go through your claude.ai login and count against the plan's limits.${when ? ` On the plan since ${when}; before that, the API key.` : ""}`,
			}
		: {
				label: "on the API key",
				title: `Requests carry your API key and are billed per token.${when ? ` On the key since ${when}; before that, the Claude plan.` : ""}`,
			};
}
