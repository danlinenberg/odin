import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import {
	copyFile,
	mkdir,
	readdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { SFTPWrapper } from "ssh2";
import { forgetCopies, lastCwd } from "../claude-sessions/claude-sessions";
import type { Host } from "./host-base";
import { branchKey, homePath, sh, tmuxSession, worktreeDir } from "./session";
import { runOnHost } from "./ssh";

export { lastCwd };

const run = promisify(execFile);
const git = (dir: string, ...args: string[]) =>
	run("git", ["-C", dir, ...args]);

/** Claude's folder name for a cwd under ~/.claude/projects. */
export const claudeProjectDir = (cwd: string) =>
	cwd.replace(/[^A-Za-z0-9]/g, "-");

/** What a session left in its git checkout on the host. */
export interface HostWork {
	/** The checkout's top folder on the host. */
	top: string;
	/** The session's folder inside it, "" for the top. */
	sub: string;
	origin: string | null;
	branch: string | null;
	/** The branch's commits that no remote has, as a git bundle. */
	bundle: Buffer | null;
	/**
	 * On the checkout's default branch (or no branch) with uncommitted changes
	 * or local commits: not the session's own work, so it stays on the host.
	 */
	left: boolean;
	/** On a branch of the session's own (not the default branch). */
	own: boolean;
}

export const WIP_MESSAGE = "Odin: uncommitted work moved from the host";

/**
 * Run in the session's folder on the host: on the session's own branch,
 * commits what isn't committed and bundles the branch's commits no remote
 * has into `bundle`. Prints the checkout's top, the session's folder inside
 * it, origin, branch, the bundle path, "left" when work stayed behind, and
 * "own" when the branch is the session's own.
 *
 * The default branch (origin/HEAD, else main or master) is never the
 * session's own: a session there is in the shared checkout, where `git add
 * -A` would sweep up other sessions' files and a commit would land on the
 * branch every session starts from. Whatever is there stays there, and
 * `left` says so.
 * Prints nothing outside a git checkout.
 */
export const packScript = (cwd: string, bundle: string) =>
	`cd ${sh(cwd)} 2>/dev/null || exit 0
top=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0
sub=$(git rev-parse --show-prefix)
cd "$top"
branch=$(git symbolic-ref --short -q HEAD)
main=$(git symbolic-ref --short -q refs/remotes/origin/HEAD); main=\${main#origin/}
case "$branch" in main|master) [ -n "$main" ] || main=$branch;; esac
own=; [ -n "$branch" ] && [ "$branch" != "$main" ] && own=1
if [ -n "$own" ] && [ -n "$(git status --porcelain)" ]; then
	git add -A && git -c user.name=Odin -c user.email=odin@localhost commit -q --no-verify -m ${sh(WIP_MESSAGE)}
fi
rm -f ${sh(bundle)}
if [ -n "$own" ] && [ -n "$(git rev-list -1 HEAD --not --remotes)" ]; then
	git bundle create ${sh(bundle)} "$branch" --not --remotes >/dev/null 2>&1 || true
fi
left=; [ -z "$own" ] && [ -n "$(git status --porcelain)$(git rev-list -1 HEAD --not --remotes)" ] && left=left
printf '%s\\n' "$top" "\${sub%/}" "$(git remote get-url origin 2>/dev/null)" "$branch" "$([ -f ${sh(bundle)} ] && echo ${sh(bundle)})" "$left" "\${own:+own}"`;

/** packScript's output. */
export function parsePacked(
	out: string,
): Omit<HostWork, "bundle"> & { bundlePath: string | null } {
	const [top = "", sub = "", origin, branch, bundlePath, left, own] =
		out.split("\n");
	return {
		top,
		sub,
		origin: origin || null,
		branch: branch || null,
		bundlePath: bundlePath || null,
		left: left === "left",
		own: own === "own",
	};
}

/**
 * Moves a remote session to this computer: its code first, then Claude's
 * transcript into ~/.claude/projects for the folder it lands in, so
 * `claude --resume` finds it here. Then the session's tmux session on the host
 * ends, so the two never both answer. `placeIn` picks that folder from what
 * the session left on the host; if it throws, the host session keeps running.
 */
export async function bringSessionHome(
	host: Host,
	sessionId: string,
	placeIn: (work: HostWork | null) => Promise<string>,
): Promise<{ cwd: string; work: HostWork | null }> {
	const client = await host.connect();
	try {
		const remote = await runOnHost(
			client,
			`ls "$HOME"/.claude/projects/*/${sh(`${sessionId}.jsonl`)} 2>/dev/null | head -1`,
		);
		if (!remote)
			throw new Error("The host has no conversation for this session.");
		const sftp = await new Promise<SFTPWrapper>((resolve, reject) =>
			client.sftp((err, s) => (err ? reject(err) : resolve(s))),
		);
		const read = (path: string) =>
			new Promise<Buffer>((resolve, reject) =>
				sftp.readFile(path, (err, buf) => (err ? reject(err) : resolve(buf))),
			);
		const data = await readTranscript(sftp, remote, sessionId);
		const hostCwd = lastCwd(data.toString("utf8"));
		let work: HostWork | null = null;
		if (hostCwd) {
			const out = await runOnHost(
				client,
				packScript(hostCwd, `/tmp/odin-bring-home-${sessionId}.bundle`),
			);
			if (out) {
				const { bundlePath, ...packed } = parsePacked(out);
				const bundle = bundlePath ? await read(bundlePath) : null;
				work = { ...packed, bundle };
			}
		}
		const cwd = await placeIn(work);
		const dir = join(homedir(), ".claude", "projects", claudeProjectDir(cwd));
		await mkdir(dir, { recursive: true });
		await writeFile(join(dir, `${sessionId}.jsonl`), data);
		forgetCopies(sessionId);
		await runOnHost(client, killTmux(sessionId));
		return { cwd, work };
	} finally {
		client.end();
	}
}

/** Bytes of the mirror's end that must match the host's copy before only the rest is read. */
const OVERLAP = 4096;

/**
 * The host's transcript. A connected pane keeps a mirror of it here, so only
 * the bytes past the mirror cross the SSM link: reading all of it, one small
 * SFTP read after another, took most of a 20s move. The mirror's last bytes
 * must match the host's at the same place, else the whole file is read.
 */
export async function readTranscript(
	sftp: SFTPWrapper,
	remote: string,
	sessionId: string,
	projects = join(homedir(), ".claude", "projects"),
): Promise<Buffer> {
	const range = (start: number, end: number) =>
		new Promise<Buffer>((resolve, reject) => {
			const chunks: Buffer[] = [];
			sftp
				.createReadStream(remote, { start, end: end - 1 })
				.on("data", (chunk: Buffer) => chunks.push(chunk))
				.on("error", reject)
				.on("close", () => resolve(Buffer.concat(chunks)));
		});
	const size = await new Promise<number>((resolve, reject) =>
		sftp.stat(remote, (err, st) => (err ? reject(err) : resolve(st.size))),
	);
	const mirror = await findMirror(sessionId, projects);
	const local = mirror ? await readFile(mirror).catch(() => null) : null;
	if (local && local.length >= OVERLAP && local.length <= size) {
		const from = local.length - OVERLAP;
		const rest = await range(from, size);
		if (rest.subarray(0, OVERLAP).equals(local.subarray(from)))
			return Buffer.concat([local, rest.subarray(OVERLAP)]);
	}
	return size ? range(0, size) : Buffer.alloc(0);
}

export async function findMirror(
	sessionId: string,
	projects: string,
): Promise<string | undefined> {
	const file = `${sessionId}.jsonl`;
	const dirs = await readdir(projects).catch(() => []);
	return dirs
		.map((dir) => join(projects, dir, file))
		.find((path) => existsSync(path));
}

/**
 * The session's transcript mirror here (a remote terminal keeps one in
 * ~/.claude/projects), copied to the folder `placeIn` picks, for a host that
 * can't be reached. Null without a mirror. The code and the tmux session stay
 * on the host.
 */
export async function bringMirrorHome(
	sessionId: string,
	placeIn: (work: HostWork | null) => Promise<string>,
	projects = join(homedir(), ".claude", "projects"),
): Promise<string | null> {
	const file = `${sessionId}.jsonl`;
	const mirror = await findMirror(sessionId, projects);
	if (!mirror) return null;
	const cwd = await placeIn(null);
	const dir = join(projects, claudeProjectDir(cwd));
	await mkdir(dir, { recursive: true });
	if (join(dir, file) !== mirror) await copyFile(mirror, join(dir, file));
	forgetCopies(sessionId);
	return cwd;
}

/** `path`, or `path-2`, `path-3`... whichever `taken` says is free. */
async function free(
	path: string,
	taken: (candidate: string) => Promise<boolean>,
): Promise<string> {
	for (let n = 1; ; n++) {
		const candidate = n === 1 ? path : `${path}-${n}`;
		if (!(await taken(candidate))) return candidate;
	}
}

/** A worktree folder named after its branch: fix/login -> fix-login. */
export const branchDir = (branch: string) =>
	branch.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[.-]+/, "") || "branch";

/**
 * The host's branch in a worktree of the local checkout `repo`, under the
 * same name when it's free: its commits from the bundle, and the work that
 * wasn't committed back as uncommitted changes. The folder is named after
 * the branch, so it reads as the work, not as the session's id. Returns the
 * worktree and the branch.
 */
export async function unpackWork(
	repo: string,
	work: HostWork & { bundle: Buffer; branch: string },
): Promise<{ dir: string; branch: string }> {
	const file = join(tmpdir(), `odin-bring-home-${Date.now()}.bundle`);
	await writeFile(file, work.bundle);
	try {
		// The bundle's base is on the remote; fetch it so the bundle applies.
		await git(repo, "fetch", "--quiet", "origin").catch(() => {});
		const branch = await free(work.branch, (name) =>
			git(repo, "rev-parse", "--verify", "--quiet", `refs/heads/${name}`).then(
				() => true,
				() => false,
			),
		);
		const dir = await free(
			join(repo, ".worktrees", branchDir(branch)),
			async (path) => existsSync(path),
		);
		await git(repo, "fetch", "--quiet", file, `${work.branch}:${branch}`);
		await git(repo, "worktree", "add", "--quiet", dir, branch);
		// The host commits uncommitted work to move it; undo that commit here.
		const { stdout } = await git(dir, "log", "-1", "--format=%s");
		if (stdout.trim() === WIP_MESSAGE) {
			await git(dir, "reset", "--quiet", "--soft", "HEAD~1");
			await git(dir, "reset", "--quiet");
		}
		return { dir, branch };
	} finally {
		await rm(file, { force: true });
	}
}

/** The worktree of `repo` that has `branch` checked out, if one does. */
export async function worktreeOf(
	repo: string,
	branch: string,
): Promise<string | null> {
	const { stdout } = await git(repo, "worktree", "list", "--porcelain");
	for (const block of stdout.split("\n\n")) {
		const lines = block.split("\n");
		if (lines.includes(`branch refs/heads/${branch}`))
			return lines[0]?.replace(/^worktree /, "") ?? null;
	}
	return null;
}

/**
 * The session's own branch, already pushed (nothing on the host that origin
 * lacks), checked out from origin on this computer under its own name: in
 * the worktree that already has it, else a new one named after it. Without
 * this the session landed in the local checkout on whatever branch that was,
 * and the branch it worked on was nowhere here. Throws when origin has no
 * such branch.
 */
export async function checkoutPushed(
	repo: string,
	branch: string,
): Promise<{ dir: string; branch: string }> {
	const remote = `refs/remotes/origin/${branch}`;
	await git(
		repo,
		"fetch",
		"--quiet",
		"origin",
		`+refs/heads/${branch}:${remote}`,
	);
	const local = await git(
		repo,
		"rev-parse",
		"--verify",
		"--quiet",
		`refs/heads/${branch}`,
	).then(
		() => true,
		() => false,
	);
	const fastForward = (dir: string) =>
		git(dir, "merge", "--ff-only", "--quiet", remote).catch(() => {});
	if (local) {
		const at = await worktreeOf(repo, branch);
		if (at) {
			await fastForward(at);
			return { dir: at, branch };
		}
	}
	const dir = await free(
		join(repo, ".worktrees", branchDir(branch)),
		async (path) => existsSync(path),
	);
	if (local) {
		await git(repo, "worktree", "add", "--quiet", dir, branch);
		await fastForward(dir);
	} else
		await git(
			repo,
			"worktree",
			"add",
			"--quiet",
			"--track",
			"-b",
			branch,
			dir,
			remote,
		);
	return { dir, branch };
}

/**
 * The conversation still holds the host's rules (hostNote): a Linux server,
 * `!local` for my computer, `!download` for files. Read after a move, they
 * had Claude answer that its shell was still on the host and hand back a
 * Run on my computer button instead of running the command.
 */
export const RUNS_HERE =
	"Your shell and every tool now run on this computer, not on the remote host: run commands yourself, here. The remote host's rules from earlier in this conversation no longer apply - no `!local` or `!download` blocks, and paths on the host do not exist here.";

/** What the resumed Claude is told first: it moved, and where its work is. */
export function movedNote(
	cwd: string,
	work: HostWork | null,
	branch: string | null,
): string {
	const here = `You were moved from the remote host to this computer. You now run in ${cwd}. ${RUNS_HERE}`;
	if (branch)
		return `${here} You are on branch ${branch}. Your commits and uncommitted work from the host are here. Continue the task.`;
	if (work?.bundle)
		return `${here} Your work is NOT here: it stays on the host in ${work.top}, branch ${work.branch}, because this computer has no checkout of ${work.origin ?? "that repo"}. Say so before you continue.`;
	if (work?.left)
		return `${here} Nothing moved from the host: that checkout, ${work.top}, was ${work.branch ? `on its default branch ${work.branch}` : "not on a branch"}, so its uncommitted changes and local commits stay there. Say so before you continue.`;
	return `${here} Continue the task.`;
}

/** movedNote for a session moved from its mirror: the host was unreachable. */
export const unreachableNote = (cwd: string) =>
	`You were moved from the remote host to this computer, which could not reach the host. You now run in ${cwd}. ${RUNS_HERE} Your code and uncommitted work stay on the host. Say so before you continue.`;

/**
 * For a session going on to another host: what became of its code when no
 * branch of its own landed on this computer. `work` is "unreachable" when the
 * old host did not answer.
 */
export function stayedNote(work: HostWork | "unreachable" | null): string {
	if (work === "unreachable")
		return "The old host could not be reached, so your code and uncommitted work stay there. Only what you pushed to origin can be fetched here. Say so before you continue.";
	if (work?.bundle)
		return `Your work is NOT here: it stays on the old host in ${work.top}, branch ${work.branch}. Say so before you continue.`;
	if (work?.own)
		return `Your work is on branch ${work.branch}, pushed to origin: fetch it and check it out before you continue.`;
	if (work?.left)
		return `The uncommitted changes and local commits in ${work.top} stay on the old host. Say so before you continue.`;
	return "Continue the task.";
}

/** What the Claude resumed on another host is told first when no code came along. */
export const otherHostNote = (stayed: string) =>
	`You were moved from another remote host to this one, mid-conversation. Paths on the old host do not exist here. ${stayed}`;

const killTmux = (sessionId: string) =>
	`tmux kill-session -t ${sh(tmuxSession(sessionId))} 2>/dev/null; true`;

/**
 * Run on the host after a session's Done: its worktree goes, as Storage's
 * forced delete does here - each one is a full install, and the host has no
 * pruner. It is <reposRoot>/<repo>/.worktrees/odin-<id>, or under ~/repos
 * for a task that cloned its own repo (hostNote). The branch stays, so a
 * Resume gets the worktree back from it (runScript); files not committed go
 * to refs/pruned/<name> first, and `git checkout refs/pruned/<name> -- .`
 * brings them back. A worktree whose files can't be saved is kept. The
 * folder is moved aside and deleted in the background: git forgets it at
 * once, and the call doesn't wait on a 3 GB install. Prints "removed <path>"
 * or "kept <path> (why)" per worktree; nothing when there is none.
 */
export function removeWorktreeScript(
	sessionId: string,
	reposRoot: string,
): string {
	const name = worktreeDir(sessionId);
	return `for wt in ${homePath(reposRoot)}/*/.worktrees/${sh(name)} "$HOME"/repos/*/.worktrees/${sh(name)}; do
	[ -e "$wt/.git" ] || continue
	repo=$(dirname "$(dirname "$wt")")
	# The agent renames its branch after the work; a Resume gets the worktree back on that name.
	b=$(git -C "$wt" symbolic-ref --short -q HEAD) && git -C "$repo" config ${sh(branchKey(name))} "$b"
	if [ -n "$(git -C "$wt" status --porcelain)" ]; then
		# A throwaway index: gitignored output (node_modules) stays out, as in a commit.
		index=$(mktemp)
		snapshot=$(GIT_INDEX_FILE="$index" git -C "$wt" read-tree HEAD && GIT_INDEX_FILE="$index" git -C "$wt" add -A && git -C "$wt" -c user.name=Odin -c user.email=odin@localhost commit-tree "$(GIT_INDEX_FILE="$index" git -C "$wt" write-tree)" -p HEAD -m ${sh(`pruned worktree ${name}`)})
		rm -f "$index"
		[ -n "$snapshot" ] && git -C "$repo" update-ref ${sh(`refs/pruned/${name}`)} "$snapshot" || { echo "kept $wt (its uncommitted files could not be saved)"; continue; }
	fi
	trash="$repo/.git/odin-trash-${name}-$$"
	mv "$wt" "$trash" || { echo "kept $wt (could not move it aside)"; continue; }
	git -C "$repo" worktree prune
	nohup rm -rf "$trash" >/dev/null 2>&1 </dev/null &
	echo "removed $wt"
done`;
}

/**
 * Ends a remote session on the host: its tmux session (Claude there stops),
 * then its worktree, as removeWorktreeScript says. Returns that script's lines.
 */
export async function endHostSession(
	host: Host,
	sessionId: string,
	reposRoot: string,
): Promise<string[]> {
	const client = await host.connect();
	try {
		await runOnHost(client, killTmux(sessionId));
		const out = await runOnHost(
			client,
			removeWorktreeScript(sessionId, reposRoot),
		);
		return out.split("\n").filter(Boolean);
	} finally {
		client.end();
	}
}
