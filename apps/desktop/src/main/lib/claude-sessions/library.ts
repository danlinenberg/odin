import { readFile } from "node:fs/promises";
import {
	listTranscripts,
	projectsRoot,
	sessionName,
	type TranscriptMessage,
	transcriptLinks,
} from "./claude-sessions";

/** A link Library lists: an artifact a session published, or a Notion page it named. */
export interface LibraryLink {
	kind: "artifact" | "notion";
	url: string;
	/** What the session called it: the line around the link, else the page title in a Notion url. */
	title: string;
	sessionId: string;
	project: string;
	/** What the session that published it was about: its opening ask, as a title. */
	session?: string;
	/** When the session last quoted it, ms. */
	at: number;
}

const ARTIFACT_URL = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[\w-]+/g;
// ")" is excluded so a markdown [label](url) ends at the url.
const NOTION_URL =
	/https:\/\/(?:(?:www\.)?notion\.so|app\.notion\.com|[\w-]+\.notion\.site)\/[^\s)>\]"'`|]+/g;
const NOTION_ID = /[0-9a-f]{32}/;

/** "…/Spot-Instances-<id>" as "Spot Instances"; null for a bare /p/<id> row link. */
function notionTitle(url: string): string | null {
	const id = NOTION_ID.exec(url)?.[0];
	if (!id) return null;
	const slug = url
		.split("?")[0]
		?.split("/")
		.pop()
		?.replace(new RegExp(`-?${id}$`), "");
	if (!slug || slug === "p") return null;
	try {
		return decodeURIComponent(slug).replace(/-+/g, " ").trim() || null;
	} catch {
		return null;
	}
}

/**
 * What a line calls the link on it: a markdown [label](url), else the line
 * minus the link and markdown.
 */
function lineLabel(line: string, url: string): string {
	const linked = new RegExp(
		`\\[([^\\]]+)\\]\\(\\s*${url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
	).exec(line)?.[1];
	return (linked ?? line.replace(url, ""))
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
					title: found.get(url)?.title ?? (lineLabel(line, url) || "Artifact"),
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

/** Per transcript, kept while its size and mtime hold. */
const cache = new Map<string, { key: string; links: LibraryLink[] }>();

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
	for (const file of files) {
		const key = `${file.bytes}:${file.updatedAt}`;
		let links = cache.get(file.path);
		if (links?.key !== key) {
			let jsonl: string;
			try {
				jsonl = await readFile(file.path, "utf8");
			} catch {
				continue;
			}
			const session = sessionName(jsonl) ?? undefined;
			links = {
				key,
				links: libraryLinksIn(transcriptLinks(jsonl), file).map((link) => ({
					...link,
					session,
				})),
			};
			cache.set(file.path, links);
		}
		for (const link of links.links) {
			const id =
				link.kind === "notion"
					? (NOTION_ID.exec(link.url)?.[0] ?? link.url)
					: link.url;
			const seen = byUrl.get(id);
			if (!seen || seen.at < link.at) byUrl.set(id, link);
		}
	}
	return [...byUrl.values()].sort((a, b) => b.at - a.at);
}
