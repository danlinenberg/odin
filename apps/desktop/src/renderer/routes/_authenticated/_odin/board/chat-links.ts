const PR_URL =
	/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull|issues)\/(\d+)/g;
const JIRA_URL =
	/https:\/\/[\w.-]+\.atlassian\.net\/browse\/([A-Z][A-Z0-9]+-\d+)/g;

/**
 * "#676" and "CRR-851" this session has a URL for - a PR it opened or listed,
 * a ticket it fetched. Only these get linked: a bare number with no URL behind
 * it in the conversation could be any repo's.
 */
export function collectRefs(texts: string[]): Map<string, string> {
	return new Map(texts.flatMap(refPairs));
}

/** One text's refs as [ref, url] pairs, in collectRefs' order. */
export function refPairs(text: string): [string, string][] {
	const pairs: [string, string][] = [];
	for (const [url, number] of text.matchAll(PR_URL))
		pairs.push([`#${number}`, url]);
	for (const [url, key] of text.matchAll(JIRA_URL))
		pairs.push([key as string, url]);
	return pairs;
}

/** Code, existing markdown links and raw URLs - left exactly as written. */
const KEEP = /(```[\s\S]*?```|`[^`\n]*`|\[[^\]]*\]\([^)]*\)|https?:\/\/\S+)/g;
const REF = /(?:\bPR\s+)?#(\d+)\b|\b([A-Z][A-Z0-9]+-\d+)\b/g;

/** Turn known refs in Claude's markdown into links. */
export function linkify(text: string, refs: Map<string, string>): string {
	if (refs.size === 0) return text;
	return text
		.split(KEEP)
		.map((part, index) =>
			// split() with one capture group puts the kept parts at odd indexes.
			index % 2 === 1
				? part
				: part.replace(REF, (match, number?: string, key?: string) => {
						const url = refs.get(number ? `#${number}` : (key ?? ""));
						return url ? `[${match}](${url})` : match;
					}),
		)
		.join("");
}

/** A host with a path and no scheme ("claude.ai/artifact/x"); not a file path ("src/a.ts"), whose first segment has no dot. */
const BARE_URL =
	/(?<![\w./@:-])((?:[a-z0-9-]+\.)+[a-z]{2,6}\/[^\s)\]]*[^\s)\].,;:!?])/g;

/**
 * Give scheme-less URLs an https:// so Markdown links them. Summaries often
 * shorten "https://claude.ai/..." to "claude.ai/...", which renders as plain text.
 */
export function withSchemes(text: string): string {
	return text
		.split(KEEP)
		.map((part, index) =>
			index % 2 === 1 ? part : part.replace(BARE_URL, "https://$1"),
		)
		.join("");
}

/** What a pasted reply link says after the path, so an agent knows what to read. */
const REPLY_HINT = " (one reply: the line in that file with this uuid)";
const REPLY_LINK = new RegExp(
	`~/\\.claude/projects/\\*/([\\w-]+)\\.jsonl#([\\w-]+)(?:${REPLY_HINT.replace(/[()]/g, "\\$&")})?`,
	"g",
);

/**
 * A link to one reply, to paste in a prompt: the session's transcript and the
 * reply's line in it. Claude Code in any session on the same machine reads it
 * with no help from Odin, and the chat draws it as a link (withReplyLinks).
 * A reply's id is its transcript line's uuid plus ":<block>", which only the
 * chat needs.
 */
export function replyLink(sessionId: string, replyId: string): string {
	return `~/.claude/projects/*/${sessionId}.jsonl#${replyId.replace(/:\d+$/, "")}${REPLY_HINT}`;
}

/** Reply links in a message as markdown links the chat follows (replyTarget). */
export function withReplyLinks(text: string): string {
	return text
		.split(KEEP)
		.map((part, index) =>
			index % 2 === 1
				? part
				: part.replace(REPLY_LINK, "[link to a reply](#reply=$1/$2)"),
		)
		.join("");
}

/** The session and reply a clicked `#reply=` link names. */
export function replyTarget(
	href: string | null | undefined,
): { sessionId: string; replyId: string } | null {
	const [, sessionId, replyId] =
		href?.match(/^#reply=([\w-]+)\/([\w-]+)$/) ?? [];
	return sessionId && replyId ? { sessionId, replyId } : null;
}
