import type { SlackPerson } from "./agent-talk/logic";
import { githubAccessToken, githubApiFetch } from "./github-token";
import { jiraRequestContext } from "./jira-token";
import { linkKind } from "./link-kind";

/**
 * Whose face a task shows: the person it is from, else the first teammate its
 * text names or links - a Slack message's author, a ticket's reporter, a pull
 * request's author. A task's text never gives me: my own face on my own list
 * says nothing.
 */
export interface TaskPerson {
	name: string;
	photo: string;
}

/** My Slack workspace, as the names in a task are read against it. */
export interface Team {
	people: SlackPerson[];
	/** Apart from the people: a bot is a face only where it is who a task is from. */
	bots: SlackPerson[];
	/** My Slack user id. */
	me: string | null;
	/** The workspace's name: a shared account's first name is often a word of it. */
	workspace: string;
}

const LINK = /https?:\/\/[^\s<>"')\]|]+/g;
/** A first name alone counts only where a person is meant, not in "Will it work". */
const BEFORE = `(?:${[
	"ask",
	"tell",
	"ping",
	"help",
	"remind",
	"remove",
	"add",
	"onboard",
	"with",
	"for",
	"from",
	"by",
	"to",
	"cc",
]
	.map(
		(word) =>
			`[${word.charAt(0).toUpperCase()}${word.charAt(0)}]${word.slice(1)}`,
	)
	.join("|")})\\s+`;
const AFTER =
	"(?:['\u2019]s\\b|\\s+(?:and|asked|asks|wants|wanted|needs|said|says|sent)\\b)";

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The person who goes by exactly this name; null for nobody or several. */
export function personNamed(
	people: SlackPerson[],
	name: string,
): SlackPerson | null {
	const said = name.trim().toLowerCase();
	const hits = people.filter((p) =>
		p.names.some((n) => n.toLowerCase() === said),
	);
	return hits.length === 1 ? (hits[0] ?? null) : null;
}

/**
 * The first teammate a text names: "@riley", a full name in any case, or a
 * capitalised first name only one person has, next to a word that takes a
 * person ("ask Riley", "Riley's laptop").
 */
export function personInText(team: Team, text: string): SlackPerson | null {
	const words = text.replace(LINK, " ");
	const lower = words.toLowerCase();
	const workspace = team.workspace.toLowerCase().split(/\s+/);
	const firstOf = (p: SlackPerson) => p.name.split(/\s+/)[0] ?? "";
	const sharing = new Map<string, number>();
	for (const p of team.people)
		sharing.set(firstOf(p), (sharing.get(firstOf(p)) ?? 0) + 1);

	let best: { at: number; person: SlackPerson } | null = null;
	for (const person of team.people) {
		if (person.id === team.me) continue;
		const first = firstOf(person);
		const patterns: RegExp[] = [];
		for (const name of new Set([...person.names, first])) {
			if (!name || !lower.includes(name.toLowerCase())) continue;
			const whole = `${escaped(name)}(?![\\p{L}\\p{N}_])`;
			// "@riley" is one person only when no one else goes by it.
			if (name !== first || sharing.get(first) === 1)
				patterns.push(new RegExp(`(?<![\\p{L}\\p{N}_.])@${whole}`, "iu"));
			if (name.includes(" "))
				patterns.push(new RegExp(`(?<![\\p{L}\\p{N}_])${whole}`, "iu"));
		}
		if (
			sharing.get(first) === 1 &&
			/^\p{Lu}/u.test(first) &&
			!workspace.includes(first.toLowerCase()) &&
			words.includes(first)
		) {
			const name = escaped(first);
			patterns.push(
				new RegExp(
					`(?<![\\p{L}\\p{N}_])(?:(?<=\\b${BEFORE})${name}(?![\\p{L}\\p{N}_])|${name}(?=${AFTER}))`,
					"u",
				),
			);
		}
		for (const pattern of patterns) {
			const at = words.search(pattern);
			if (at >= 0 && (!best || at < best.at)) best = { at, person };
		}
	}
	return best?.person ?? null;
}

const LINKS_READ = 5;
const KEEP_MS = 60 * 60_000;
/** Who each link is from, by profile and url; a link nobody was found for too. */
const linked = new Map<
	string,
	{ at: number; value: Promise<TaskPerson | null> }
>();

const face = (person: SlackPerson | null | undefined): TaskPerson | null =>
	person?.photo ? { name: person.name, photo: person.photo } : null;

/** The Slack photo when the name is in Slack (null for me), else the source's own. */
function known(
	team: Team,
	name: string,
	photo: string | undefined,
): TaskPerson | null {
	const person = personNamed(team.people, name);
	if (person?.id && person.id === team.me) return null;
	return face(person) ?? (photo ? { name, photo } : null);
}

async function readLink(url: string, team: Team): Promise<TaskPerson | null> {
	const link = linkKind(url);
	if (link?.kind === "slack") {
		const { slackLinkUser } = await import("lib/trpc/routers/slack");
		const id = await slackLinkUser(url);
		return face(team.people.find((p) => p.id === id));
	}
	if (link?.kind === "github") {
		const token = await githubAccessToken();
		if (!token) return null;
		const res = await githubApiFetch(
			`https://api.github.com/repos/${link.repo}/issues/${link.number}`,
			{ headers: { Accept: "application/vnd.github+json" } },
			token,
		);
		if (!res.ok) return null;
		const { user, author_association: tie } = (await res.json()) as {
			user?: { login: string; avatar_url?: string; type?: string };
			author_association?: string;
		};
		const { readOdinConfig } = await import("lib/trpc/routers/odin-config");
		const config = readOdinConfig();
		const mine = [
			config.githubLogin,
			...(config.githubAccounts ?? []).map((a) => a.login),
		].map((login) => login?.toLowerCase());
		// A stranger's issue on a public repo is not someone on the team.
		if (
			!user ||
			user.type === "Bot" ||
			mine.includes(user.login.toLowerCase()) ||
			!["OWNER", "MEMBER", "COLLABORATOR"].includes(tie ?? "")
		)
			return null;
		return known(team, user.login, user.avatar_url);
	}
	if (link?.kind === "jira") {
		const ctx = await jiraRequestContext();
		if (!ctx) return null;
		const res = await fetch(
			`${ctx.base}/rest/api/3/issue/${link.key}?fields=reporter`,
			{
				headers: {
					Authorization: ctx.authorization,
					Accept: "application/json",
				},
			},
		);
		if (!res.ok) return null;
		const reporter = (
			(await res.json()) as {
				fields?: {
					reporter?: {
						displayName?: string;
						accountType?: string;
						avatarUrls?: Record<string, string>;
					} | null;
				};
			}
		).fields?.reporter;
		// Apps and help-desk customers have accounts too.
		return reporter?.displayName && reporter.accountType === "atlassian"
			? known(team, reporter.displayName, reporter.avatarUrls?.["48x48"])
			: null;
	}
	return null;
}

function personOfLink(
	url: string,
	team: Team,
	profileId: string,
): Promise<TaskPerson | null> {
	const key = `${profileId} ${url}`;
	const hit = linked.get(key);
	if (hit && Date.now() - hit.at < KEEP_MS) return hit.value;
	if (linked.size > 1000) linked.clear();
	const value = readLink(url, team).catch(() => null);
	linked.set(key, { at: Date.now(), value });
	return value;
}

/** My own photo: the one in Slack, else in Jira; null with neither. */
export async function myPhoto(team: Team): Promise<string | null> {
	const slack = team.people.find((p) => p.id === team.me)?.photo;
	if (slack) return slack;
	try {
		const ctx = await jiraRequestContext();
		if (!ctx) return null;
		const res = await fetch(`${ctx.base}/rest/api/3/myself`, {
			headers: {
				Authorization: ctx.authorization,
				Accept: "application/json",
			},
		});
		if (!res.ok) return null;
		const me = (await res.json()) as { avatarUrls?: Record<string, string> };
		return me.avatarUrls?.["48x48"] ?? null;
	} catch {
		return null;
	}
}

export async function taskPerson(
	task: { person: string | null; texts: string[] },
	team: Team,
	profileId: string,
): Promise<TaskPerson | null> {
	if (task.person)
		return face(
			personNamed(team.people, task.person) ??
				personNamed(team.bots, task.person),
		);
	for (const text of task.texts) {
		const named = face(personInText(team, text));
		if (named) return named;
		for (const url of (text.match(LINK) ?? [])
			.filter((link) => linkKind(link))
			.slice(0, LINKS_READ)) {
			const from = await personOfLink(url, team, profileId);
			if (from) return from;
		}
	}
	return null;
}
