import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { activeProfileId } from "lib/trpc/routers/odin-config";
import { defaultFolder, machineRepos } from "lib/trpc/routers/repos";
import { claudeAuthStatus, claudeSignInState } from "lib/trpc/routers/system";
import type { ComputerFacts } from "shared/first-run";
import { profileOf } from "shared/odin-profile";
import { cardProfiles, cardTitles } from "./card-titles";
import { searchSessions } from "./claude-sessions";
import { inGitRepo, readGitState } from "./git-check";

/** The welcome screen waits at most this long; what has no answer by then is unknown. */
const LIMIT_MS = 5_000;

/** `check`'s answer, or null when it fails or takes too long. */
export async function withinLimit<T>(
	check: Promise<T>,
	ms = LIMIT_MS,
): Promise<T | null> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	return Promise.race([
		check.catch(() => null),
		new Promise<null>((resolve) => {
			timer = setTimeout(() => resolve(null), ms);
		}),
	]).finally(() => clearTimeout(timer));
}

/**
 * The checkout with the newest commit, pull or branch switch. Read off Git's
 * own log file, so a Mac without Git is not asked to install it.
 */
export async function newestProject(
	repos: string[],
): Promise<ComputerFacts["project"]> {
	const dated = await Promise.all(
		repos.map(async (path) => ({
			path,
			name: basename(path),
			at: await stat(join(path, ".git", "logs", "HEAD")).then(
				(file) => file.mtimeMs,
				() => 0, // no commit yet, so nothing changed in it
			),
		})),
	);
	const newest = dated.sort((a, b) => b.at - a.at)[0];
	return newest?.at ? newest : null;
}

/** The title only: nothing else of the conversation reaches the window. */
async function newestConversation(): Promise<ComputerFacts["conversation"]> {
	// Huginn's chats open with no launch prompt, so fromOdin misses them. Every
	// session Odin ran has its id here.
	const ranInOdin = cardProfiles();
	const { sessions } = await searchSessions({
		limit: 5,
		maxFiles: 30,
		fromOdin: false,
		includes: (sessionId) => !(sessionId in ranInOdin),
	});
	const found = sessions.find(({ cwd }) => cwd && existsSync(cwd));
	if (!found?.cwd) return null;
	const title = found.title.split("\n")[0]?.trim() ?? "";
	return {
		sessionId: found.sessionId,
		title: title.length > 70 ? `${title.slice(0, 69)}…` : title,
		cwd: found.cwd,
		at: found.updatedAt,
		needsGit: inGitRepo(found.cwd),
	};
}

/** Whose board cards there are, open or closed since. */
function cardHistory() {
	const profiles = cardProfiles();
	const active = activeProfileId();
	const owners = Object.keys(cardTitles()).map((id) => profileOf(profiles[id]));
	return {
		hasHistory: owners.includes(active),
		usedElsewhere: owners.some((owner) => owner !== active),
	};
}

export async function readComputerFacts(): Promise<ComputerFacts> {
	const [claude, git, folder, project, conversation, accounts] =
		await Promise.all([
			withinLimit(claudeAuthStatus()),
			withinLimit(readGitState()),
			withinLimit(defaultFolder()),
			withinLimit(machineRepos().then(newestProject)),
			withinLimit(newestConversation()),
			withinLimit(
				import("lib/trpc/routers/connections").then((connections) =>
					connections.connectionStatuses(),
				),
			),
		]);
	return {
		claude:
			claude?.signedIn === true
				? "signed-in"
				: claude?.signedIn === false
					? "signed-out"
					: "unknown",
		signIn: claudeSignInState(),
		git: git ?? "unknown",
		home: homedir(),
		odinFolder: join(homedir(), "Odin"),
		defaultFolder: folder
			? { path: folder, needsGit: inGitRepo(folder) }
			: null,
		project,
		conversation,
		connections: accounts
			? accounts.filter((account) => account.configured).length
			: null,
		...cardHistory(),
	};
}
