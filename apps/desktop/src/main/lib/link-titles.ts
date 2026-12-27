import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ODIN_HOME_DIR } from "./app-environment";
import { githubAccessToken, githubApiFetch } from "./github-token";
import { jiraRequestContext } from "./jira-token";
import { linkKind } from "./link-kind";

/**
 * A page's own name, for a Library link nothing named: a pull request's
 * title, a Jira ticket's summary, else the page's og:title or <title>.
 * Looked up once per link and kept in link-titles.json, so Library shows
 * "Fix the login timeout" where it would show "github.com" or "repo #12".
 */

/** A title a page gives everyone who isn't signed in, or a block page: says nothing of the link. */
const NO_NAME =
	/^(?:(?:[^:|]{1,40}[:|] ?)?(?:sign ?in|log ?in|login|sign up|404|page not found|access denied|just a moment|attention required)\b|(?:not found|forbidden|redirecting|loading\W*|error|untitled|x|claude artifact)$)/i;

/** Links a GET may act on (unsubscribe, confirm, a sign-in token): never fetched. */
const ACTS =
	/unsubscribe|opt-?out|confirm|verify|token|magic|reset|password|login|logout|sign-?in|auth|invite|accept|approve|decline|cancel|delete|track|click|redirect|\/r\/|\/c\//i;

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	"#39": "'",
	nbsp: " ",
};

/** The og:title, else the <title>, of a page's html; null when it names nothing. */
export function titleOfHtml(html: string): string | null {
	const raw =
		/<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)["']/i.exec(
			html,
		)?.[1] ??
		/<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:title["']/i.exec(
			html,
		)?.[1] ??
		/<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1];
	if (!raw) return null;
	const title = cleanTitle(raw.replace(/^GitHub - /, ""));
	return title && !NO_NAME.test(title) ? title : null;
}

/** Entities decoded, on one line, cut to a row's length. */
function cleanTitle(text: string): string {
	return text
		.replace(/&(#?\w+);/g, (whole, name: string) =>
			name.startsWith("#x")
				? String.fromCodePoint(Number.parseInt(name.slice(2), 16))
				: name.startsWith("#") && name !== "#39"
					? String.fromCodePoint(Number(name.slice(1)))
					: (ENTITIES[name] ?? whole),
		)
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 140);
}

/**
 * Whether a page's title only names its site, the way an app gives every page
 * of it one title: "Acme Console" on console.acme.com/users/7.
 */
export function namesOnlySite(title: string, url: string): boolean {
	try {
		const { hostname, pathname } = new URL(url);
		if (pathname === "/") return false;
		const host = hostname.replace(/[^\p{L}\d]/gu, "");
		const words = title.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];
		return words.length > 0 && words.every((word) => host.includes(word));
	} catch {
		return false;
	}
}

/** A post on X as "Author: what it says", from X's public embed answer; its page is titled only "X". */
export function titleOfPost(embed: {
	author_name?: string;
	html?: string;
}): string | null {
	const author = embed.author_name?.trim();
	if (!author) return null;
	const words = (/<p[^>]*>([\s\S]*?)<\/p>/.exec(embed.html ?? "")?.[1] ?? "")
		.replace(/<br\s*\/?>/g, " ")
		.replace(/<[^>]+>/g, "")
		.replace(/https:\/\/t\.co\/\w+|pic\.twitter\.com\/\w+/g, "");
	const said = cleanTitle(words);
	return said ? cleanTitle(`${author}: ${said}`) : `Post by ${author} on X`;
}

/** Whether Odin may GET a link to read its name: https, and nothing a visit could act on. */
export function mayFetchTitle(url: string): boolean {
	try {
		const parsed = new URL(url);
		return (
			parsed.protocol === "https:" &&
			!ACTS.test(`${parsed.pathname}${parsed.search}`)
		);
	} catch {
		return false;
	}
}

async function pageTitle(url: string): Promise<string | null> {
	const link = linkKind(url);
	if (link?.kind === "github") {
		const token = await githubAccessToken();
		if (!token) return null;
		const res = await githubApiFetch(
			`https://api.github.com/repos/${link.repo}/issues/${link.number}`,
			{ headers: { Accept: "application/vnd.github+json" } },
			token,
		);
		if (!res.ok) return null;
		return ((await res.json()) as { title?: string }).title?.trim() || null;
	}
	if (link?.kind === "jira") {
		const ctx = await jiraRequestContext();
		if (!ctx) return null;
		const res = await fetch(
			`${ctx.base}/rest/api/3/issue/${link.key}?fields=summary`,
			{
				headers: {
					Authorization: ctx.authorization,
					Accept: "application/json",
				},
			},
		);
		if (!res.ok) return null;
		const summary = ((await res.json()) as { fields?: { summary?: string } })
			.fields?.summary;
		return summary ? `${link.key}: ${summary}` : null;
	}
	const post =
		/^https:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(\w+\/status\/\d+)/.exec(
			url,
		)?.[1];
	if (post) {
		const res = await fetch(
			`https://publish.twitter.com/oembed?omit_script=1&url=https://x.com/${post}`,
			{ signal: AbortSignal.timeout(6000) },
		);
		return res.ok ? titleOfPost(await res.json()) : null;
	}
	if (!mayFetchTitle(url)) return null;
	const res = await fetch(url, {
		redirect: "follow",
		signal: AbortSignal.timeout(6000),
		headers: { Accept: "text/html" },
	});
	if (!res.ok || !res.headers.get("content-type")?.includes("text/html"))
		return null;
	// The <head> is near the top: no need to read a whole page.
	const reader = res.body?.getReader();
	if (!reader) return null;
	let html = "";
	while (html.length < 100_000) {
		const { done, value } = await reader.read();
		if (done) break;
		html += new TextDecoder().decode(value);
		if (/<\/head>/i.test(html)) break;
	}
	void reader.cancel();
	return titleOfHtml(html);
}

/** A found name, or null with when the lookup found none (retried after a week). */
type Saved = { title: string | null; at: number };

const RETRY_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SAVED = 3000;
const PER_CALL = 40;
const AT_ONCE = 6;

const savedPath = () => join(ODIN_HOME_DIR, "link-titles.json");
let saved: Record<string, Saved> | null = null;
const running = new Set<string>();

function load(): Record<string, Saved> {
	if (saved) return saved;
	try {
		saved = JSON.parse(readFileSync(savedPath(), "utf8"));
	} catch {
		saved = {};
	}
	return saved as Record<string, Saved>;
}

function save(): void {
	const all = load();
	const urls = Object.keys(all);
	// Oldest lookups go first once the file holds more than MAX_SAVED.
	if (urls.length > MAX_SAVED)
		for (const url of urls
			.sort((a, b) => (all[a]?.at ?? 0) - (all[b]?.at ?? 0))
			.slice(0, urls.length - MAX_SAVED))
			delete all[url];
	try {
		writeFileSync(savedPath(), JSON.stringify(all));
	} catch (error) {
		console.warn("[link-titles] not saved:", error);
	}
}

/**
 * The names already found for these links, by url. Links not looked up yet
 * (or not for a week, when the last try found none) are looked up in the
 * background, a few at a time; Library's next read shows what they found.
 */
export function linkTitles(urls: string[]): Map<string, string> {
	const all = load();
	const found = new Map<string, string>();
	const due: string[] = [];
	for (const url of urls) {
		const hit = all[url];
		// A name saved before NO_NAME knew its pattern, like "Datadog: Log In".
		if (hit?.title && !NO_NAME.test(hit.title)) found.set(url, hit.title);
		else if (
			!running.has(url) &&
			// A saved name NO_NAME now refuses is looked up again right away.
			(!hit || hit.title || Date.now() - hit.at > RETRY_MS) &&
			due.length < PER_CALL
		)
			due.push(url);
	}
	if (due.length) void lookUp(due);
	return found;
}

async function lookUp(urls: string[]): Promise<void> {
	for (const url of urls) running.add(url);
	const queue = [...urls];
	const worker = async () => {
		for (let url = queue.shift(); url; url = queue.shift()) {
			let title: string | null = null;
			try {
				title = await pageTitle(url);
			} catch {
				// Offline, a timeout, a refused page: try again in a week.
			}
			load()[url] = { title, at: Date.now() };
			running.delete(url);
		}
	};
	await Promise.all(Array.from({ length: AT_ONCE }, worker));
	save();
}
