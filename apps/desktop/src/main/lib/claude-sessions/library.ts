import {
	listTranscripts,
	projectsRoot,
	type TranscriptMessage,
	transcriptLinksOfFile,
} from "./claude-sessions";
import type { LineReader } from "./lines";

/**
 * A link Library lists: an artifact a session published, a Notion page it
 * named, or a link in what a connector showed it (a Slack message, a ticket).
 */
export interface LibraryLink {
	kind: "artifact" | "notion" | "link";
	url: string;
	/** What the session called it: the line around the link, else the page title in a Notion url. */
	title: string;
	/** What the chat message that shared it said of it: a name when nothing better is found. */
	said?: string;
	sessionId: string;
	project: string;
	/** What the session that published it was about: its opening ask, as a title. */
	session?: string;
	/** When the session last quoted it, ms. */
	at: number;
	/** The connector it was seen through ("Slack", "Jira"); none when a turn quoted it. */
	via?: string;
}

const ARTIFACT_URL = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[\w-]+/g;
// ")" is excluded so a markdown [label](url) ends at the url.
const NOTION_URL =
	/https:\/\/(?:(?:www\.)?notion\.so|app\.notion\.com|[\w-]+\.notion\.site)\/[^\s)>\]"'`|]+/g;
const NOTION_ID = /[0-9a-f]{32}/;

/** "…/Spot-Instances-<id>" as "Spot Instances"; null for a bare /p/<id> row link. */
function notionTitle(url: string): string | null {
	// The path names the page: a chat's id is in ?t=, a block's in the #.
	const path = url.split(/[?#]/)[0] ?? "";
	const id = NOTION_ID.exec(path)?.[0];
	if (!id) return null;
	const slug = path
		.split("/")
		.pop()
		?.replace(new RegExp(`-?${id}$`), "");
	if (!slug || slug === "p") return null;
	try {
		return (
			decodeURIComponent(slug)
				.replace(/-+/g, " ")
				// A slug drops the apostrophe: "What s new".
				.replace(/(\w) ([st]) /g, "$1'$2 ")
				.trim() || null
		);
	} catch {
		return null;
	}
}

/** A label that only spells its link's address out, whole or shortened: "claude.ai/artifact/…?sk=…". */
function isAddress(label: string, url: string): boolean {
	const bare = url.replace(/^https:\/\/(?:www\.)?/, "");
	const text = label.replace(/^(?:https?:\/\/)?(?:www\.)?/, "");
	const host = bare.split(/[/?#]/)[0] ?? bare;
	return (
		label.includes("://") ||
		bare.startsWith(text) ||
		(!/\s/.test(text) && text.startsWith(`${host}/`))
	);
}

/**
 * What a line calls the link on it: a markdown [label](url), else the line
 * minus the link and markdown.
 */
function lineLabel(line: string, url: string): string {
	const linked = new RegExp(
		`\\[([^\\]]+)\\]\\(\\s*${url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
	).exec(line)?.[1];
	// The rest of the address goes with it: a shared artifact's ?sk= key.
	const at = line.indexOf(url);
	const rest = line.slice(at + url.length).replace(/^[^\s)>\]"'`|]+/, "");
	const label =
		linked && !isAddress(linked, url) ? linked : line.slice(0, at) + rest;
	return label
		.replace(/\[[^\]\s]*…[^\]\s]*\]\(\s*\)/g, "")
		.replace(/\[([^\]]*)\]\(\s*\)/g, "$1")
		.replace(/[*_`#>]|^\s*[-•\d.]+\s/g, "")
		.replace(/[\s:(-]+$/, "")
		.trim()
		.slice(0, 140);
}

/**
 * The artifacts a session published and the Notion pages it named, newest
 * mention first, each named by its first mention: that is the turn that
 * published it, where later ones are action items about it. Artifacts count only from Claude's turns: a link you pasted
 * in is someone else's. Notion rows quoted as bare /p/<id> are skipped - a
 * session reading a database names dozens, and none says what it is.
 */
export function libraryLinksIn(
	messages: TranscriptMessage[],
	session: { sessionId: string; project: string; updatedAt: number },
): LibraryLink[] {
	const found = new Map<string, LibraryLink>();
	for (const message of messages) {
		const at = (message.at && Date.parse(message.at)) || session.updatedAt;
		for (const line of message.text.split("\n")) {
			const artifacts =
				message.role === "assistant" ? (line.match(ARTIFACT_URL) ?? []) : [];
			for (const url of artifacts)
				found.set(url, {
					kind: "artifact",
					url,
					title: found.get(url)?.title || lineLabel(line, url),
					sessionId: session.sessionId,
					project: session.project,
					at,
				});
			for (const match of line.match(NOTION_URL) ?? []) {
				// A link that ends a sentence takes its full stop with it.
				const url = match.replace(/[.,;:!?]+$/, "");
				const title = notionTitle(url);
				if (!title) continue;
				const key = NOTION_ID.exec(url)?.[0] ?? url;
				found.set(key, {
					kind: "notion",
					url,
					title,
					sessionId: session.sessionId,
					project: session.project,
					at,
				});
			}
		}
	}
	return [...found.values()].sort((a, b) => b.at - a.at);
}

/** A link in what a connector returned, before it is a LibraryLink. */
export interface ViewedLink {
	url: string;
	title: string;
	/** The words around it in the chat message that shared it. */
	said?: string;
	via: string;
	at: string | null;
}

/** "mcp__claude_ai_Slack__slack_read_thread" as "Slack", "mcp__plugin_x_slack__…" as "slack". */
function connectorOfTool(name: string): string | null {
	const server = name.match(/^mcp__(.+?)__/)?.[1];
	if (!server || server === "claude-artifacts") return null;
	const plain = server.startsWith("plugin_")
		? (server.split("_").pop() ?? server)
		: server.replace(/^claude_ai_/, "");
	return plain.replace(/_/g, " ");
}

/** Odin's own connection (`action=service --data-urlencode service=slack`) as "Slack". */
function connectorOfCommand(command: string): string | null {
	if (!command.includes("action=service")) return null;
	// Output mixed with another tool's, like a gh pr view: no telling whose a link is.
	if (/(?:^|[\s;&|(])(?:gh|git|aws)\s/.test(command)) return null;
	const service = command.match(/service=(\w+)/)?.[1];
	return service ? service[0]?.toUpperCase() + service.slice(1) : null;
}

/**
 * Lookups, not reads: a search or a listing names dozens of pages nobody
 * opened, and a write echoes back what the session itself sent.
 */
const NOT_VIEWED =
	/search|list|create|send|update|delete|remove|add_|post|upload|draft|comment|react|auth/i;

const VIEWED_URL = /https:\/\/[^\s)>\]"'`|\\<]+/g;

/** A mail's click and open tracking: a redirect to the real page, or a pixel. */
const TRACKING_HOST =
	/customeriomail|customer\.io|nylas\.com|gainsightcloud|mandrillapp|mcsv\.net|hubspotlinks|sparkpost|mailjet|postmarkapp|^c\.gle$|^notifications\.google\.com$|^(?:click|clicks|track|tracking|trk)\./;
const TRACKING_PATH = /^\/(?:e3t\/|wf\/(?:click|open)\b|ls\/click\b)/;

/** A link a visit acts on or that carries a secret: a sign-in, a reset, an invite key. */
const ACTS_PATH =
	/reset-?password|\/activate|\/verify|\/confirm|\/magic|\/sign-?(?:in|up)|\/login/i;
const ACTS_QUERY = /(?:^|[?&#])(?:key|token|code|otp|email_token)=/i;

/** A site's boilerplate page, linked from every footer. */
const BOILERPLATE =
	/\/(?:privacy(?:-policy)?|terms(?:-of-(?:service|use))?|legal|code-?of-?conduct|contact(?:-us)?|support)\/?$|\/privacy-policy-/i;

/** Links that are plumbing, not something to go back to. */
function isResource(url: string, via = ""): boolean {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return false;
	}
	const host = parsed.hostname;
	// An address cut off mid-word in a shortened result.
	if (!host.includes(".")) return false;
	const path = parsed.pathname;
	// A template's placeholder, not an address: ${name}.
	if (url.includes("${") || /%7B/i.test(path)) return false;
	// An address with a user in it is a clone or a credential, never a page.
	if (parsed.username) return false;
	if (
		/^api[.-]|^graph\.|^avatars?\.|gravatar|slack-edge|slack-files|googleusercontent|atl-paas|^tel\.|^meet\.google|^fonts\.|(?:^|[.-])(?:img|images|assets|static|cdn)[.-]/.test(
			host,
		)
	)
		return false;
	// The message itself: Slack bookmarks already list the ones you keep, and
	// an email links to its own thread and its mailing list's copy.
	if (/(?:^|\.)slack\.com$|^mail\.google\.com$/.test(host)) return false;
	if (host === "groups.google.com" && path.includes("/d/msgid/")) return false;
	// A newsletter's plumbing: its mailing-list host or an unsubscribe page.
	if (
		/list-manage|kmail-lists|klaviyo|mailchimp|sendgrid|mailgun|hubspotemail|unsubscribe/i.test(
			`${host}${path}`,
		)
	)
		return false;
	if (TRACKING_HOST.test(host) || TRACKING_PATH.test(path)) return false;
	// A shared secret or a dev tunnel: gone or private by the time anyone looks back.
	if (/^share\.1password\.com$|ngrok/.test(host)) return false;
	if (ACTS_PATH.test(path) || ACTS_QUERY.test(`${parsed.search}${parsed.hash}`))
		return false;
	// A brand's social profile from an email's footer or signature.
	const segments = path.split("/").filter(Boolean);
	if (
		/(?:^|\.)(?:facebook|instagram|twitter|x|tiktok|pinterest|youtube|linkedin|trustpilot)\.com$/.test(
			host,
		) &&
		(segments.length <= 1 ||
			(segments.length === 2 &&
				/^(?:company|groups|channel|c|user|pages|review)$/.test(
					segments[0] ?? "",
				)))
	)
		return false;
	// A site's home page in a mail, from a signature or a footer: nothing particular to go back to.
	if (
		/mail/i.test(via) &&
		segments.length === 0 &&
		!parsed.hash.startsWith("#/")
	)
		return false;
	// LinkedIn's own mail: invites, messages and people, and its help pages.
	if (/mail/i.test(via) && /(?:^|\.)linkedin\.com$/.test(host)) return false;
	// Google's redirect around another link, as a calendar invite has it.
	if (host === "www.google.com" && path === "/url") return false;
	if (BOILERPLATE.test(path)) return false;
	// A link's footer origin, in its own campaign tags.
	const params = parsed.searchParams;
	if (
		/sig(?:nature)?$/i.test(params.get("utm_source") ?? "") ||
		/footer/i.test(
			`${params.get("utm_campaign") ?? ""} ${params.get("utm_content") ?? ""} ${params.get("utm_medium") ?? ""}`,
		)
	)
		return false;
	if (/\/(?:rest|api)\//.test(path)) return false;
	if (/google\.com$/.test(host) && /^\/(?:calendar|maps|gmail)/.test(path))
		return false;
	// Claude Code's "Generated with Claude Code" line under every PR and commit.
	if (/^(?:www\.)?claude\.com$/.test(host) && path === "/claude-code")
		return false;
	// GitHub's own settings, and the "open a pull request" link a push prints.
	if (host === "github.com" && /^\/settings\/|\/pull\/new\//.test(path))
		return false;
	// An image, a download or a clone address, also when junk trails the extension.
	return !/\.(?:png|jpe?g|gif|svg|webp|ico|pkg|dmg|zip|exe|msi|git)(?:$|%20)/i.test(
		path,
	);
}

/** An email footer's link: nothing anyone goes back to. */
const FOOTER =
	/^(?:unsubscribe|manage (?:your )?(?:preferences|subscription)|view (?:it )?in (?:your )?browser|privacy policy|terms(?: of (?:service|use))?|follow us\b)/i;

/** A brand's logo, linked to its home page: its image's alt text, like "Acme Logo". */
const LOGO = /\blogo$/i;

/** Labels that say nothing of the page: the page's own name says more. */
const VAGUE =
	/^(?:here|click here|this|this link|link|read more|learn more|see more|more|view|open|custom|download|download (?:our|the) app|artifact|פה|כאן|לינק|קישור|website|facebook|instagram|twitter|x|linkedin|youtube|tiktok)$/i;

/** A record's id, like "rec-1a2b3c4d": says nothing of the page. */
const ID_ONLY = /^[a-z]{2,6}-(?=[a-f]*\d)[0-9a-f]{6,}$/i;

/** What the text around a link calls it: Slack's <url|label>, or a markdown [label](url). */
function viewedLabel(text: string, index: number, url: string): string {
	const after = text.slice(index + url.length, index + url.length + 200);
	const before = text.slice(Math.max(0, index - 200), index);
	const label = (
		after.match(/^\|([^>]+)>/)?.[1] ??
		before.match(/\[([^\]]+)\]\(\s*$/)?.[1] ??
		""
	).trim();
	return isAddress(label, url) || VAGUE.test(label) || ID_ONLY.test(label)
		? ""
		: label;
}

/** Chat markup as plain words; "" for fewer than two, which name nothing. */
function plainWords(text: string): string {
	const plain = text
		.replace(/<[^>|]*\|([^>]*)>/g, "$1")
		.replace(/<[^>]*>|https?:\/\/\S+|:[a-z][\w+-]*:/g, " ")
		.replace(/&amp;/g, "&")
		.replace(/&[lg]t;|[*_`~]/g, " ")
		.replace(/\s+/g, " ")
		.replace(/^[\s>•.,:;)\]-]+|[\s:,;.([<–-]+$/g, "");
	if (!/\p{L}\S*\s+\S*[\p{L}\d]/u.test(plain)) return "";
	return plain.length > 100
		? `${plain.slice(0, 100).replace(/\s+\S*$/, "")}…`
		: plain;
}

/**
 * What a chat message says of a link it shares: the sentence that leads to
 * it, else the words after it, else the nearest line above in the same
 * message. A list right above is skipped: the line over the list names it.
 */
export function wordsAround(text: string, index: number, url: string): string {
	// A result is often JSON, its line breaks spelled out as \n.
	const breaks = /\\n|\n/;
	const above = text
		.slice(Math.max(0, index - 1500), index)
		.replace(/<$/, "")
		.split(breaks);
	// The message starts after its own "text":" key, or after "alex 2026-01-03T00:00:00Z ".
	const start = /\\?":\s*\\?"|\d{4}-\d\d-\d\dT[\d:.]+Z?\s/;
	const field = (line: string) => line.split(start).pop() ?? "";
	const isField = (line: string) => field(line) !== line;
	const lead = above.pop() ?? "";
	// Words past another link on the line are about that one.
	const link = /<?https?:\/\/[^\s>]+(?:[^<>\n]*>)?/;
	const sentences = (field(lead).split(link).pop() ?? "")
		.split(/[.!?]\s+/)
		.map(plainWords);
	const before = sentences.at(-1);
	if (before) return before;
	const after = plainWords(
		(
			text
				.slice(index + url.length, index + url.length + 300)
				.split(breaks)[0] ?? ""
		)
			.replace(/^(?:\|[^>]*)?>/, "")
			.replace(/<?https?:.*$/, "")
			.replace(/\\?".*$/, ""),
	);
	if (after) return after;
	if (isField(lead)) return "";
	// Slack's connector quotes a message with ">": a line without it is another message's or a header.
	const quoted = (line: string) => /^\s*>/.test(line);
	for (const line of above.reverse().slice(0, 8)) {
		if (quoted(line) !== quoted(lead)) return "";
		const isBullet = /^[\s>]*(?:[•*-]|\d+\.)\s/.test(field(line));
		const words = isBullet ? "" : plainWords(field(line));
		if (words) return words;
		if (isField(line)) return "";
	}
	return "";
}

/** Most links one connector result adds: past it, the result is a listing. */
const MAX_PER_RESULT = 20;

/**
 * The links in what connectors showed a session: Slack messages it read, a
 * Jira ticket, a Notion page, an email. Each Claude.ai or plugin MCP tool
 * counts, and so does Odin's own connection run from a shell.
 */
export function viewedLinksReader(): LineReader & { links: ViewedLink[] } {
	const links: ViewedLink[] = [];
	const pending = new Map<string, string>();
	return {
		links,
		line(raw, entry) {
			if (!raw.includes('"tool_')) return;
			const parsed = entry() as Record<string, unknown> | undefined;
			if (!parsed || parsed.isSidechain) return;
			const content = (parsed.message as { content?: unknown } | undefined)
				?.content;
			if (!Array.isArray(content)) return;
			const at = typeof parsed.timestamp === "string" ? parsed.timestamp : null;
			for (const block of content) {
				if (block?.type === "tool_use") {
					const name = String(block.name ?? "");
					const command = String(block.input?.command ?? "");
					const via = name.startsWith("mcp__")
						? connectorOfTool(name)
						: name === "Bash"
							? connectorOfCommand(command)
							: null;
					const what = name.startsWith("mcp__")
						? (name.split("__").pop() ?? "")
						: (command.match(/path=([^"'\s&?]+)/)?.[1] ?? "");
					if (via && !NOT_VIEWED.test(what)) pending.set(block.id, via);
				} else if (block?.type === "tool_result") {
					const via = pending.get(block.tool_use_id);
					if (!via) continue;
					pending.delete(block.tool_use_id);
					if (block.is_error) continue;
					const text =
						typeof block.content === "string"
							? block.content
							: Array.isArray(block.content)
								? block.content
										.map((part: { text?: unknown }) =>
											typeof part?.text === "string" ? part.text : "",
										)
										.join("\n")
								: "";
					let kept = 0;
					for (const match of text.matchAll(VIEWED_URL)) {
						const url = match[0].replace(/[.,;:!?]+$/, "");
						if (!isResource(url, via)) continue;
						const title = viewedLabel(text, match.index ?? 0, match[0]);
						if (FOOTER.test(title) || LOGO.test(title)) continue;
						// A link a tool attaches to every answer, like Datadog's <metrics_explorer_url>.
						if (
							/<\w*_url>\s*$/.test(
								text.slice(
									Math.max(0, (match.index ?? 0) - 40),
									match.index ?? 0,
								),
							)
						)
							continue;
						// A markdown image, ![alt](url): a picture in the mail, not a page.
						if (
							text
								.slice(Math.max(0, (match.index ?? 0) - 200), match.index ?? 0)
								.match(/!\[[^\]]*\]\(\s*$/)
						)
							continue;
						// Chat only: the text around a mail's link is its layout.
						const said =
							!title && /slack/i.test(via)
								? wordsAround(text, match.index ?? 0, match[0])
								: "";
						links.push({
							url,
							title,
							...(said && { said }),
							via,
							at,
						});
						if (++kept >= MAX_PER_RESULT) break;
					}
				}
			}
		},
	};
}

/**
 * Viewed links as Library rows, one per page, named by the first label any
 * mention gave it, else a Notion url's title, else left for Library to name.
 */
export function viewedLibraryLinks(
	viewed: ViewedLink[],
	session: { sessionId: string; project: string; updatedAt: number },
): LibraryLink[] {
	const found = new Map<string, LibraryLink>();
	for (const link of viewed) {
		const notion = NOTION_ID.exec(link.url)?.[0];
		const isNotion = /notion\.(?:so|com|site)\//.test(link.url) && notion;
		const key = isNotion ? notion : link.url;
		const seen = found.get(key);
		const title =
			seen?.title ||
			link.title ||
			(isNotion ? (notionTitle(link.url) ?? "") : "");
		// A database's rows come as bare /p/<id> links that say nothing of what they are.
		if (isNotion && !title) continue;
		found.set(key, {
			kind: isNotion
				? "notion"
				: /claude\.ai\/(?:code\/)?artifact\//.test(link.url)
					? "artifact"
					: "link",
			url: link.url,
			title,
			said: seen?.said || link.said,
			sessionId: session.sessionId,
			project: session.project,
			at: (link.at && Date.parse(link.at)) || session.updatedAt,
			via: link.via,
		});
	}
	return [...found.values()];
}

/** "https://claude.ai/code/artifact/abc" as "abc": one artifact, whichever url names it. */
function artifactId(url: string): string | null {
	return url.match(/claude\.ai\/(?:code\/)?artifact\/([\w-]+)/)?.[1] ?? null;
}

/** Text of a tool result, whether a string or a list of text blocks. */
function resultText(content: unknown): string[] {
	if (typeof content === "string") return [content];
	if (!Array.isArray(content)) return [];
	return content
		.map((part: { text?: unknown }) =>
			typeof part?.text === "string" ? part.text : "",
		)
		.filter(Boolean);
}

/**
 * Artifact names from the artifacts tool's own calls: the title a publish
 * gave it, and the title beside each url a listing or read returned. These
 * are the names claude.ai shows, where the line a session wrote is not.
 */
export function artifactTitlesReader(): LineReader & {
	titles: Map<string, string>;
} {
	const titles = new Map<string, string>();
	const pending = new Map<string, string>();
	const clean = (title: string) =>
		title.replace(/<\/?untrusted-document-[\w-]*>/g, "").trim();
	const walk = (value: unknown, given: string, top: boolean) => {
		if (Array.isArray(value)) {
			for (const item of value) walk(item, given, false);
			return;
		}
		if (!value || typeof value !== "object") return;
		const record = value as Record<string, unknown>;
		const id = typeof record.url === "string" ? artifactId(record.url) : null;
		if (id) {
			// A publish's own title is the newest name; a listing's is claude.ai's.
			const named =
				(top && given) ||
				(typeof record.title === "string" ? clean(record.title) : "");
			if (named) titles.set(id, named);
		}
		for (const child of Object.values(record))
			if (child && typeof child === "object") walk(child, given, false);
	};
	return {
		titles,
		line(raw, entry) {
			if (!raw.includes("claude-artifacts") && !raw.includes('"tool_result"'))
				return;
			const parsed = entry() as Record<string, unknown> | undefined;
			const content = (parsed?.message as { content?: unknown } | undefined)
				?.content;
			if (!Array.isArray(content)) return;
			for (const block of content) {
				if (block?.type === "tool_use") {
					if (!String(block.name ?? "").startsWith("mcp__claude-artifacts__"))
						continue;
					const title = block.input?.title;
					pending.set(block.id, typeof title === "string" ? title.trim() : "");
				} else if (block?.type === "tool_result") {
					const given = pending.get(block.tool_use_id);
					if (given === undefined) continue;
					pending.delete(block.tool_use_id);
					if (block.is_error) continue;
					for (const text of resultText(block.content)) {
						try {
							walk(JSON.parse(text), given, true);
						} catch {
							// Not JSON: a notice or the artifact's own document.
						}
					}
				}
			}
		},
	};
}

/** Per transcript, kept while its size and mtime hold. */
const cache = new Map<
	string,
	{ key: string; links: LibraryLink[]; titles: Map<string, string> }
>();

/**
 * Library's artifacts and Notion pages, across the newest `maxFiles` sessions,
 * one row per link (its newest mention wins).
 */
export async function libraryLinks({
	root = projectsRoot(),
	maxFiles = 300,
	includes = () => true,
}: {
	root?: string;
	maxFiles?: number;
	includes?: (sessionId: string) => boolean;
} = {}): Promise<LibraryLink[]> {
	const files = (await listTranscripts(root))
		.filter((file) => includes(file.sessionId))
		.slice(0, maxFiles);
	const byUrl = new Map<string, LibraryLink>();
	const artifactTitles = new Map<string, string>();
	for (const file of files) {
		const key = `${file.bytes}:${file.updatedAt}`;
		let links = cache.get(file.path);
		if (links?.key !== key) {
			let read: Awaited<ReturnType<typeof transcriptLinksOfFile>>;
			const viewed = viewedLinksReader();
			const named = artifactTitlesReader();
			try {
				read = await transcriptLinksOfFile(file.path, [viewed, named]);
			} catch {
				continue;
			}
			const session = read.name ?? undefined;
			links = {
				key,
				links: [
					...libraryLinksIn(read.links, file),
					...viewedLibraryLinks(viewed.links, file),
				].map((link) => ({
					...link,
					session,
				})),
				titles: named.titles,
			};
			cache.set(file.path, links);
		}
		// Files come newest first, so the newest name of an artifact wins.
		for (const [id, title] of links.titles)
			if (!artifactTitles.has(id)) artifactTitles.set(id, title);
		for (const link of links.links) {
			const id =
				link.kind === "notion"
					? (NOTION_ID.exec(link.url)?.[0] ?? link.url)
					: link.kind === "artifact"
						? (artifactId(link.url) ?? link.url)
						: link.url;
			const seen = byUrl.get(id);
			// What a session said a link is outranks what a connector showed it.
			const outranks =
				!seen ||
				(seen.via && !link.via) ||
				(!seen.via === !link.via && seen.at < link.at);
			const [kept, other] = outranks ? [link, seen] : [seen, link];
			// Either mention's name beats a row with none.
			byUrl.set(id, {
				...kept,
				title: kept.title || other?.title || "",
				said: kept.said || other?.said,
			});
		}
	}
	return [...byUrl.values()]
		.map((link) => {
			const id = link.kind === "artifact" ? artifactId(link.url) : null;
			const title = id && artifactTitles.get(id);
			return title ? { ...link, title } : link;
		})
		.sort((a, b) => b.at - a.at);
}
