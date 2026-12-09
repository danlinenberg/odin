import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { app } from "electron";
import {
	readOdinConfig,
	resolveGithubToken,
} from "lib/trpc/routers/odin-config";
import { projectRepos, scanRepos } from "lib/trpc/routers/repos";
import { ODIN_HOME_DIR } from "main/lib/app-environment";
import { appState } from "main/lib/app-state";
import { ownerRepoOf } from "main/lib/claude-sessions";

/**
 * Remove session worktrees whose PR already merged or closed - each one is a
 * full install, and sessions leave them in every repo they work in: 79 dead
 * ones across a dozen repos filled the disk. The rules live in
 * scripts/prune-worktrees.sh, which is also runnable by hand with --dry-run.
 *
 * Every repo on the machine with a linked worktree gets a pass. The script comes
 * from the Odin checkout (`odinRepo` in odin.json, or the one a dev run runs
 * from), so an install with no checkout prunes nothing on its own. GitHub's token comes from Settings → Connections: it
 * lets the script tell a merged PR from unmerged work when main has since
 * changed the same files; repos it can't see fall back to gh's own logins.
 */
// Settings → Storage turns this off; read every pass, so no restart needed.
const EVERY_MS = 10 * 60 * 1000;
const FIRST_RUN_MS = 5 * 60 * 1000;

const run = promisify(execFile);

let repos: Promise<string[]> | null = null;

const SCRIPT = "scripts/prune-worktrees.sh";

/** The checkout's script - what the 10-minute pruner runs. */
function pruneScript(): string | null {
	const odinRepo =
		process.env.ODIN_REPO_DIR ??
		readOdinConfig().odinRepo ??
		// A dev run is a checkout: apps/desktop is two levels down.
		(app.isPackaged ? undefined : path.join(app.getAppPath(), "../.."));
	const script = odinRepo && path.join(odinRepo, SCRIPT);
	return script && existsSync(script) ? script : null;
}

/**
 * Settings → Storage runs only when you open it or press Delete, so an install
 * with no checkout uses the copy shipped in the app.
 */
function storageScript(): string | null {
	const shipped = path.join(process.resourcesPath, "resources", SCRIPT);
	return pruneScript() ?? (existsSync(shipped) ? shipped : null);
}

/** The script's text, for a remote host to run itself (host-tokens). */
export function pruneScriptText(): string | null {
	const script = storageScript();
	return script ? readFileSync(script, "utf8") : null;
}

// The scan skips ~/Documents, so a ~/Documents/GitHub clone is only known as a project.
async function reposWithWorktrees(): Promise<string[]> {
	repos ??= scanRepos();
	const all = new Set([...(await repos), ...(await projectRepos())]);
	return [...all].filter((repo) =>
		existsSync(path.join(repo, ".git", "worktrees")),
	);
}

export const worktreePath = (repo: string, name: string) =>
	path.isAbsolute(name) ? name : path.join(repo, ".worktrees", name);

export const prunedRef = (name: string) =>
	`refs/pruned/${name
		.replace(/^\/+/, "")
		.replace(/[^A-Za-z0-9._/-]/g, "-")
		.replace(/(^|\/)\./g, "$1_.")}`;

function runScript(script: string, args: string[]) {
	const token = resolveGithubToken();
	// Through bash: a copied resource can lose its exec bit.
	return run("bash", [script, ...args], {
		env: {
			...process.env,
			// Merged means gone at the next pass, not an hour later.
			PRUNE_LANDED_MIN_AGE_HOURS: "0",
			...(token ? { GH_TOKEN: token } : {}),
		},
		timeout: 5 * 60 * 1000,
	});
}

async function prune(): Promise<void> {
	if (readOdinConfig().pruneMergedWorktrees === false) return;
	await removeDoneSessionWorktrees();
	const script = pruneScript();
	if (!script) return;
	// One repo at a time: each pass fetches and asks GitHub about every branch.
	for (const repo of await reposWithWorktrees()) {
		try {
			const { stdout } = await runScript(script, [repo]);
			const removed = stdout.split("\n").filter((l) => l.startsWith("remove"));
			if (removed.length)
				console.warn(`[main] prune-worktrees ${repo}:\n${removed.join("\n")}`);
		} catch (error) {
			const { stderr, message } = error as { stderr?: string; message: string };
			console.warn(`[main] prune-worktrees ${repo} failed:`, stderr || message);
		}
	}
}

export function startWorktreePruner(): void {
	setTimeout(() => {
		void prune();
		setInterval(() => void prune(), EVERY_MS).unref();
	}, FIRST_RUN_MS).unref();
}

export interface Verdict {
	name: string;
	/** The script would remove it: its work is on main and nothing is lost. */
	safe: boolean;
	reason: string;
}

/** The script's `remove <name> (...)` / `keep <name> (why)` lines. */
export function parseVerdicts(stdout: string): Verdict[] {
	return stdout.split("\n").flatMap((line): Verdict[] => {
		// The reason never holds a paren, so a "(" in a path stays in the name.
		const match = /^(remove|keep)\s+(.+?)(?: \(([^()]*)\))?$/.exec(line.trim());
		if (!match) return [];
		const [, verb, name = "", why = ""] = match;
		if (verb === "keep") return [{ name, safe: false, reason: why }];
		const saved = /files saved to (\S+)/.exec(why)?.[1];
		return [
			{
				name,
				safe: true,
				reason: saved
					? `Landed - its uncommitted files are saved to ${saved} first`
					: "Landed on main",
			},
		];
	});
}

export interface WorktreeInfo extends Verdict {
	repo: string;
	path: string;
	prunedRef: string;
	sizeBytes: number | null;
	/** ms; the worktree's index - a commit, checkout or staging touches it. */
	touchedAt: number | null;
}

async function sizeOf(dir: string): Promise<number | null> {
	try {
		const { stdout } = await run("du", ["-sk", dir], { timeout: 60_000 });
		return Number(stdout.split("\t")[0]) * 1024;
	} catch {
		return null;
	}
}

async function touchedAt(dir: string): Promise<number | null> {
	try {
		const gitdir = (await readFile(path.join(dir, ".git"), "utf8"))
			.replace(/^gitdir:\s*/, "")
			.trim();
		return (await stat(path.join(gitdir, "index"))).mtimeMs;
	} catch {
		return null;
	}
}

/**
 * Settings → Storage: every session worktree with what the pruner would do to
 * it. The script's --dry-run decides; nothing here second-guesses its rules.
 */
export async function listWorktrees(): Promise<WorktreeInfo[]> {
	const script = storageScript();
	if (!script) return [];
	const perRepo = await Promise.all(
		(await reposWithWorktrees()).map(async (repo) => {
			const { stdout } = await runScript(script, ["--dry-run", repo]).catch(
				(error: { stdout?: string }) => ({ stdout: error.stdout ?? "" }),
			);
			return Promise.all(
				parseVerdicts(stdout).map(async (verdict) => {
					const dir = worktreePath(repo, verdict.name);
					return {
						...verdict,
						repo,
						path: dir,
						prunedRef: prunedRef(verdict.name),
						sizeBytes: await sizeOf(dir),
						touchedAt: await touchedAt(dir),
					};
				}),
			);
		}),
	);
	return perRepo.flat();
}

/** Remove one worktree - only if the script, run on just that one, agrees, or forced. */
export async function removeWorktree(
	repo: string,
	name: string,
	/** Whatever it holds: the branch stays, uncommitted files go to refs/pruned. */
	force = false,
): Promise<boolean> {
	const script = storageScript();
	if (!script) return false;
	const { stdout } = await runScript(script, [
		"--only",
		name,
		...(force ? ["--force"] : []),
		repo,
	]);
	return parseVerdicts(stdout).some((v) => v.name === name && v.safe);
}

/**
 * Done on a session on this computer: its own worktree goes an hour later, at
 * the pruner's next pass - each one is a full install, and a finished
 * session's waited for its PR to merge. Not at once: the Done toast's Undo, or
 * a Resume a minute later, finds the folder as it was. Removed as Storage's
 * forced delete does it: the branch stays and uncommitted files go to
 * refs/pruned/<name>, so a Resume brings all of it back (reviveDoneWorktree).
 */
export const DONE_GRACE_MS = 60 * 60 * 1000;
/** As long as Task History's Done list keeps a row to resume. */
const DONE_KEEP_MS = 90 * 86_400_000;

export interface DoneSession {
	at: number;
	/** Its worktree was removed: what a Resume needs to bring it back. */
	removed?: {
		repo: string;
		dir: string;
		/** The branch it was on, or its commit when on none. */
		rev: string;
		/** The ref that holds its uncommitted files, when it had any. */
		saved?: string;
	};
}

const donePath = () => path.join(ODIN_HOME_DIR, "done-worktrees.json");

function readDone(file: string): Record<string, DoneSession> {
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return {};
	}
}

function writeDone(file: string, state: Record<string, DoneSession>) {
	mkdirSync(path.dirname(file), { recursive: true });
	writeFileSync(file, JSON.stringify(state), { mode: 0o600 });
}

/** A session left the board as Done (or to Docs, or until a reminder). */
export function markSessionDone(
	sessionId: string,
	file = donePath(),
	now = Date.now(),
): void {
	const state = readDone(file);
	state[sessionId] = { at: now };
	writeDone(file, state);
}

/** Where sessions cut their own worktrees: Odin and its agents, and Claude Code. */
const isSessionWorktree = (repo: string, dir: string) =>
	[".worktrees", ".claude/worktrees"].some((folder) =>
		dir.startsWith(`${repo}/${folder}/`),
	);

const git = async (cwd: string, ...args: string[]) =>
	(await run("git", ["-C", cwd, ...args])).stdout.trim();

export interface DoneDeps {
	/** Every pane on the board: a session there is not Done. */
	open: { sessionId?: string; cwd?: string }[];
	/** The worktree a session last worked in, or null when it used none. */
	worktreeOf: (sessionId: string) => Promise<string | null>;
	/** Storage's forced delete; false when it kept the worktree (locked). */
	remove: (repo: string, name: string) => Promise<boolean>;
	file?: string;
	now?: number;
}

/**
 * Removes the worktree of each session Done over an hour ago; returns the
 * folders removed. Left alone: a session that is back on the board, a folder
 * that is not a session worktree of its repo (the main checkout, a worktree
 * made by hand elsewhere), and one another session on the board works in -
 * that one is asked about again at the next pass.
 */
export async function removeDoneWorktrees({
	open,
	worktreeOf,
	remove,
	file = donePath(),
	now = Date.now(),
}: DoneDeps): Promise<string[]> {
	const removed: string[] = [];
	for (const [id, { at, removed: gone }] of Object.entries(readDone(file))) {
		// Read again: a Done or a Resume may have landed while git ran.
		const current = () => readDone(file)[id]?.at === at;
		const settle = (next: DoneSession | null) => {
			if (!current()) return;
			const state = readDone(file);
			if (next) state[id] = next;
			else delete state[id];
			writeDone(file, state);
		};
		if (now - at > DONE_KEEP_MS) {
			settle(null);
			continue;
		}
		if (gone || now - at < DONE_GRACE_MS) continue;
		try {
			const found = open.some((pane) => pane.sessionId === id)
				? null
				: await worktreeOf(id);
			// As git names it: on macOS a transcript's /var/... is /private/var/....
			const dir = found && (await realpath(found));
			const repo = dir && (await realpath(ownerRepoOf(dir)));
			if (!dir || !repo || !isSessionWorktree(repo, dir)) {
				settle(null);
				continue;
			}
			let shared = false;
			for (const pane of open)
				shared ||=
					[dir, found].some(
						(at) => pane.cwd === at || pane.cwd?.startsWith(`${at}/`),
					) ||
					(!!pane.sessionId && (await worktreeOf(pane.sessionId)) === found);
			if (shared) continue;
			const name = dir.startsWith(`${repo}/.worktrees/`)
				? dir.slice(`${repo}/.worktrees/`.length)
				: dir;
			const rev = await git(dir, "symbolic-ref", "--short", "-q", "HEAD").catch(
				() => git(dir, "rev-parse", "HEAD"),
			);
			const dirty = (await git(dir, "status", "--porcelain")) !== "";
			if (!current()) continue;
			if (await remove(repo, name)) {
				settle({
					at,
					removed: { repo, dir, rev, ...(dirty && { saved: prunedRef(name) }) },
				});
				removed.push(dir);
			} else settle(null);
		} catch (error) {
			console.warn(`[main] done worktree of ${id}:`, error);
			settle(null);
		}
	}
	return removed;
}

/** The pruner's pass over Done sessions, with this computer's board and disk. */
async function removeDoneSessionWorktrees(): Promise<void> {
	try {
		const { workingWorktreeOf } = await import("main/lib/claude-sessions");
		const removed = await removeDoneWorktrees({
			open: Object.values(appState.data.tabsState.panes ?? {}).map((pane) => ({
				sessionId: pane.claudeSessionId,
				// A remote session's folders are the host's.
				cwd: pane.odinRemote
					? undefined
					: (pane.cwd ?? pane.initialCwd ?? pane.odinCwd),
			})),
			worktreeOf: (sessionId) => workingWorktreeOf(sessionId),
			remove: (repo, name) => removeWorktree(repo, name, true),
		});
		if (removed.length)
			console.warn(
				`[main] done sessions' worktrees removed:\n${removed.join("\n")}`,
			);
	} catch (error) {
		console.warn("[main] done sessions' worktrees failed:", error);
	}
}

/**
 * A Done session is resumed (Undo, Task History, Docs, a reminder): it is not
 * Done any more, and a worktree removed for it comes back on its branch with
 * its uncommitted files. Throws when git cannot add it (its branch was
 * deleted): the caller falls back to reviveSessionWorktree.
 */
export async function reviveDoneWorktree(
	sessionId: string,
	file = donePath(),
): Promise<void> {
	const state = readDone(file);
	if (!(sessionId in state)) return;
	const gone = state[sessionId]?.removed;
	delete state[sessionId];
	writeDone(file, state);
	if (!gone || existsSync(gone.dir)) return;
	await git(gone.repo, "worktree", "prune");
	await git(gone.repo, "worktree", "add", gone.dir, gone.rev);
	if (gone.saved) {
		await git(gone.dir, "checkout", gone.saved, "--", ".");
		// The checkout staged them; they were not staged before.
		await git(gone.dir, "reset", "-q");
	}
}
