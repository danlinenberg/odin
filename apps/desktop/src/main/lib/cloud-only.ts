import {
	readOdinConfig,
	resolveCloudOnlyTeams,
	updateOdinConfig,
} from "lib/trpc/routers/odin-config";
import type { CloudOnly } from "shared/cloud-only";
import { githubAccountTokens } from "./github-token";

const FRESH_MS = 10 * 60_000;
const RETRY_MS = 15_000;
const PAGE = 100;

/** "acme/product, -acme/local, -alex": the teams, and the teams and people it leaves out. */
export function parseRule(rule: string) {
	const words = rule
		.toLowerCase()
		.split(/[\s,]+/)
		.filter(Boolean);
	return {
		teams: words.filter((word) => word.includes("/") && word[0] !== "-"),
		except: words.filter((word) => word[0] === "-").map((w) => w.slice(1)),
	};
}

type Ask = (path: string, token: string) => Promise<Response>;
const askGithub: Ask = (path, token) =>
	fetch(`https://api.github.com/${path}`, {
		headers: {
			Accept: "application/vnd.github+json",
			Authorization: `Bearer ${token}`,
		},
		signal: AbortSignal.timeout(10_000),
	});

/** Whether this account is in one of the rule's teams; "unknown" when GitHub won't say. */
export async function inCloudOnlyTeam(
	account: { login: string | null; token: string },
	rule: string,
	ask: Ask = askGithub,
): Promise<"yes" | "no" | "unknown"> {
	const { teams, except } = parseRule(rule);
	if (!teams.length || except.includes(account.login?.toLowerCase() ?? ""))
		return "no";
	try {
		const names: string[] = [];
		for (let page = 1, isLast = false; !isLast; page++) {
			const res = await ask(
				`user/teams?per_page=${PAGE}&page=${page}`,
				account.token,
			);
			if (!res.ok) return "unknown";
			const mine = (await res.json()) as {
				slug: string;
				organization: { login: string };
			}[];
			names.push(
				...mine.map((team) =>
					`${team.organization.login}/${team.slug}`.toLowerCase(),
				),
			);
			isLast = mine.length < PAGE;
		}
		if (except.some((team) => names.includes(team))) return "no";
		if (teams.some((team) => names.includes(team))) return "yes";
		// GitHub leaves out, without a word, the teams of an organization that
		// blocks this app or wants its own sign-in first. Asked about the
		// organization itself, it answers 403 then, and 404 to someone outside it.
		for (const org of new Set(teams.map((team) => team.split("/")[0]))) {
			const member = await ask(`user/memberships/orgs/${org}`, account.token);
			if (!member.ok && member.status !== 404) return "unknown";
		}
		return "no";
	} catch {
		return "unknown";
	}
}

let last: { key: string; at: number; answer: CloudOnly } | null = null;
let asking: { key: string; answer: Promise<CloudOnly> } | null = null;

/** Whether the active profile's person may start sessions on this computer. */
export async function cloudOnly(): Promise<CloudOnly> {
	const rule = resolveCloudOnlyTeams();
	if (!rule) return "no";
	const { githubLogin, githubToken, cloudOnlyKnown } = readOdinConfig();
	if (!githubLogin && !githubToken) return "no-github";
	const accounts = await githubAccountTokens();
	const key = [rule, ...accounts.map(({ login }) => login)].join(" ");
	const known = cloudOnlyKnown?.key === key ? cloudOnlyKnown.answer : null;
	const age =
		last?.key === key ? Date.now() - last.at : Number.POSITIVE_INFINITY;
	if (last && age < (last.answer === "unknown" ? RETRY_MS : FRESH_MS))
		return last.answer === "unknown" ? (known ?? "unknown") : last.answer;

	if (asking?.key !== key) {
		const check = async (): Promise<CloudOnly> => {
			const all = await Promise.all(
				accounts.map((account) => inCloudOnlyTeam(account, rule)),
			);
			const answer = all.includes("yes")
				? "yes"
				: all.includes("unknown") || !all.length
					? "unknown"
					: "no";
			last = { key, at: Date.now(), answer };
			if (answer !== "unknown" && answer !== known)
				updateOdinConfig({ cloudOnlyKnown: { key, answer } });
			return answer;
		};
		const answer = check().finally(() => {
			if (asking?.answer === answer) asking = null;
		});
		asking = { key, answer };
	}
	// The last answer holds while GitHub is asked again.
	if (known) {
		void asking?.answer.catch(() => {});
		return known;
	}
	return asking?.answer ?? "unknown";
}
