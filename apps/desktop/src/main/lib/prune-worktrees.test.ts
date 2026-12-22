import { expect, test } from "bun:test";
import { execFileSync, spawn } from "node:child_process";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { app } from "electron";
import {
	DONE_GRACE_MS,
	markSessionDone,
	parseVerdicts,
	prunedRef,
	pruneScript,
	removeDoneWorktrees,
	reviveDoneWorktree,
} from "./prune-worktrees";

const SCRIPT = path.resolve(
	import.meta.dir,
	"../../../../../scripts/prune-worktrees.sh",
);
const git = (cwd: string, ...args: string[]) =>
	execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** A worktree with an edit and an untracked note, last touched `days` ago. */
function staleDirtyWorktree(days: number, editedNow = false) {
	const dir = mkdtempSync(path.join(tmpdir(), "prune-"));
	git(dir, "init", "-q", "--bare", "-b", "main", "origin.git");
	git(dir, "clone", "-q", "origin.git", "repo");
	const repo = path.join(dir, "repo");
	writeFileSync(path.join(repo, "a"), "a\n");
	git(repo, "add", "a");
	git(
		repo,
		"-c",
		"user.name=t",
		"-c",
		"user.email=t@t",
		"commit",
		"-qm",
		"init",
	);
	git(repo, "push", "-q", "origin", "main");
	git(repo, "remote", "set-head", "origin", "-a");
	git(repo, "worktree", "add", "-q", "-b", "w", ".worktrees/w", "origin/main");
	const wt = path.join(repo, ".worktrees/w");
	writeFileSync(path.join(wt, "a"), "changed\n");
	writeFileSync(path.join(wt, "notes.md"), "my notes\n");
	const then = Date.now() / 1000 - days * 86400;
	const gitdir = git(wt, "rev-parse", "--absolute-git-dir");
	for (const file of [
		`${gitdir}/index`,
		`${gitdir}/HEAD`,
		`${wt}/a`,
		`${wt}/notes.md`,
	])
		utimesSync(file, then, then);
	if (editedNow) writeFileSync(path.join(wt, "notes.md"), "still writing\n");
	// The script ages a worktree by its reflog's own timestamp, too.
	const reflog = `${gitdir}/logs/HEAD`;
	const log = readFileSync(reflog, "utf8");
	writeFileSync(reflog, log.replace(/ \d{10} /g, ` ${Math.floor(then)} `));
	return repo;
}

const prune = (repo: string) =>
	execFileSync(SCRIPT, [repo], {
		encoding: "utf8",
		env: { ...process.env, PRUNE_MIN_AGE_HOURS: "0" },
	});

test("a dirty worktree left a week is removed, its files saved to a ref", () => {
	const repo = staleDirtyWorktree(10);
	expect(prune(repo)).toContain("remove w (files saved to refs/pruned/w)");
	expect(git(repo, "worktree", "list")).not.toContain(".worktrees/w");
	expect(git(repo, "show", "refs/pruned/w:a")).toBe("changed");
	expect(git(repo, "show", "refs/pruned/w:notes.md")).toBe("my notes");
});

test("a dirty worktree whose files were just edited stays", () => {
	const repo = staleDirtyWorktree(10, true);
	expect(prune(repo)).toContain("keep   w (uncommitted or untracked files)");
});

test("a worktree whose work hasn't landed goes once idle long enough, its work kept", () => {
	const repo = staleDirtyWorktree(20);
	const wt = path.join(repo, ".worktrees/w");
	const commit = (cwd: string) =>
		git(
			cwd,
			"-c",
			"user.name=t",
			"-c",
			"user.email=t@t",
			"commit",
			"-qam",
			"work",
		);
	commit(wt);
	// A second one, detached: its commit is on no branch.
	git(repo, "worktree", "add", "-q", "--detach", ".worktrees/d", "w");
	const d = path.join(repo, ".worktrees/d");
	writeFileSync(path.join(d, "a"), "detached\n");
	commit(d);
	const detachedHead = git(d, "rev-parse", "HEAD");
	const then = Math.floor(Date.now() / 1000 - 20 * 86400);
	for (const dir of [wt, d]) {
		const gitdir = git(dir, "rev-parse", "--absolute-git-dir");
		for (const file of ["index", "HEAD"])
			utimesSync(path.join(gitdir, file), then, then);
		for (const file of ["a", "notes.md"])
			if (existsSync(path.join(dir, file)))
				utimesSync(path.join(dir, file), then, then);
		const reflog = path.join(gitdir, "logs/HEAD");
		writeFileSync(
			reflog,
			readFileSync(reflog, "utf8").replace(/ \d{10} /g, ` ${then} `),
		);
	}
	// A temp pack a killed fetch left two days ago, and one being written now.
	const pack = path.join(repo, ".git/objects/pack");
	writeFileSync(path.join(pack, "tmp_pack_old"), "x");
	utimesSync(path.join(pack, "tmp_pack_old"), then, then);
	writeFileSync(path.join(pack, "tmp_pack_new"), "x");
	const run = (days?: string) =>
		execFileSync(SCRIPT, [repo], {
			encoding: "utf8",
			env: {
				...process.env,
				PRUNE_MIN_AGE_HOURS: "0",
				...(days ? { PRUNE_IDLE_REMOVE_DAYS: days } : {}),
			},
		});
	expect(run()).toContain("keep   w (has changes not on origin/main)");
	expect(existsSync(path.join(pack, "tmp_pack_old"))).toBe(false);
	expect(existsSync(path.join(pack, "tmp_pack_new"))).toBe(true);
	expect(run("30")).toContain("keep   w (has changes not on origin/main)");
	const out = run("14");
	expect(out).toContain(
		"remove w (idle; branch kept, files saved to refs/pruned/w)",
	);
	expect(out).toContain("remove d (idle; commits saved to refs/pruned/d)");
	expect(git(repo, "worktree", "list")).not.toContain(".worktrees/");
	// The branch keeps its commit, the ref its untracked notes, and the detached commit its own ref.
	expect(git(repo, "show", "w:a")).toBe("changed");
	expect(git(repo, "show", "refs/pruned/w:notes.md")).toBe("my notes");
	expect(git(repo, "rev-parse", "refs/pruned/d")).toBe(detachedHead);
}, 30_000);

test("an idle worktree whose work hasn't landed loses only its installs", () => {
	const repo = staleDirtyWorktree(5);
	const wt = path.join(repo, ".worktrees/w");
	writeFileSync(path.join(wt, ".gitignore"), "node_modules/\nbuild/\n");
	for (const dir of ["node_modules/x", "build"])
		mkdirSync(path.join(wt, dir), { recursive: true });
	writeFileSync(path.join(wt, "build", "out.js"), "x\n");
	const then = Date.now() / 1000 - 5 * 86400;
	for (const file of ["a", "notes.md", ".gitignore"])
		utimesSync(path.join(wt, file), then, then);
	const run = (days?: string) =>
		execFileSync(SCRIPT, [repo], {
			encoding: "utf8",
			env: {
				...process.env,
				PRUNE_MIN_AGE_HOURS: "0",
				...(days ? { PRUNE_IDLE_SLIM_DAYS: days } : {}),
			},
		});
	// Unset (this computer), or not idle long enough: nothing goes.
	run();
	run("7");
	expect(existsSync(path.join(wt, "node_modules"))).toBe(true);
	const out = run("3");
	expect(out).toContain("keep   w (uncommitted or untracked files)");
	expect(out).toContain("slim   w (idle, removed 1 rebuildable folders)");
	expect(existsSync(path.join(wt, "node_modules"))).toBe(false);
	expect(readFileSync(path.join(wt, "build", "out.js"), "utf8")).toBe("x\n");
	expect(readFileSync(path.join(wt, "notes.md"), "utf8")).toBe("my notes\n");
	expect(parseVerdicts(out)).toEqual([
		{ name: "w", safe: false, reason: "uncommitted or untracked files" },
	]);
}, 30_000);

// /proc tells which folder a process works in: Linux, as on a remote host.
test.skipIf(!existsSync("/proc/self/cwd"))(
	"a worktree a running Claude works in stays",
	async () => {
		const repo = staleDirtyWorktree(10);
		const wt = path.join(repo, ".worktrees/w");
		// `sleep` under Claude's process name, working in a folder of the worktree.
		const claude = path.join(
			mkdtempSync(path.join(tmpdir(), "bin-")),
			"claude",
		);
		copyFileSync(
			execFileSync("which", ["sleep"], { encoding: "utf8" }).trim(),
			claude,
		);
		const child = spawn(claude, ["30"], { cwd: wt });
		await new Promise((resolve) => setTimeout(resolve, 200));
		try {
			expect(prune(repo)).toContain("keep   w (a running Claude works in it)");
		} finally {
			child.kill();
		}
		expect(prune(repo)).toContain("remove w (files saved to refs/pruned/w)");
	},
);

test("a worktree outside .worktrees/ goes by its path, and a locked one stays", () => {
	const repo = staleDirtyWorktree(10);
	const outside = path.join(repo, "..", "sibling");
	git(repo, "worktree", "add", "-q", "-b", "s", outside, "origin/main");
	const locked = path.join(repo, "..", "locked");
	git(repo, "worktree", "add", "-q", "-b", "l", locked, "origin/main");
	git(repo, "worktree", "lock", locked);
	const out = execFileSync(SCRIPT, ["--dry-run", repo], {
		encoding: "utf8",
		env: {
			...process.env,
			PRUNE_MIN_AGE_HOURS: "0",
			PRUNE_LANDED_MIN_AGE_HOURS: "0",
		},
	});
	const real = (p: string) => git(p, "rev-parse", "--show-toplevel");
	expect(out).toContain(`remove ${real(outside)} (dry run)`);
	expect(out).toContain(`keep   ${real(locked)} (locked)`);
	expect(out).toContain("remove w (dry run, files saved to refs/pruned/w)");
});

test("a pruned path's files go to a valid ref, one per path", () => {
	const ref = prunedRef("/Users/me/.odin/worktrees/x");
	expect(ref).toBe("refs/pruned/Users/me/_.odin/worktrees/x");
	expect(prunedRef("w")).toBe("refs/pruned/w");
	expect(prunedRef("/Users/me/a-b/c")).not.toBe(prunedRef("/Users/me/a/b-c"));
	const bash = execFileSync(
		"bash",
		[
			"-c",
			`eval "$(sed -n '/^pruned_ref()/,/^}/p' "$0")"; pruned_ref "$1"`,
			SCRIPT,
			"/Users/me/.odin/worktrees/x",
		],
		{ encoding: "utf8" },
	).trim();
	expect(bash).toBe(ref);
	execFileSync("git", ["check-ref-format", ref]);
});

test("parseVerdicts reads a name that is a path with spaces or parens", () => {
	expect(parseVerdicts("keep   /Users/me/My Repos/wt (locked)")).toEqual([
		{ name: "/Users/me/My Repos/wt", safe: false, reason: "locked" },
	]);
	expect(parseVerdicts("keep   /Users/me/repo (copy)/wt (locked)")).toEqual([
		{ name: "/Users/me/repo (copy)/wt", safe: false, reason: "locked" },
	]);
});

test("parseVerdicts reads the script's remove and keep lines", () => {
	expect(
		parseVerdicts(
			[
				"remove landed (dry run)",
				"remove old-dirty (dry run, files saved to refs/pruned/old-dirty)",
				"keep   unique (has changes not on origin/main)",
				"From github.com:x/y",
				"",
			].join("\n"),
		),
	).toEqual([
		{ name: "landed", safe: true, reason: "Landed on main" },
		{
			name: "old-dirty",
			safe: true,
			reason:
				"Landed - its uncommitted files are saved to refs/pruned/old-dirty first",
		},
		{
			name: "unique",
			safe: false,
			reason: "has changes not on origin/main",
		},
	]);
});

/** A Done session whose worktree .worktrees/w has an edit and a note. */
function doneSession(ago = DONE_GRACE_MS + 1) {
	// As git names it: macOS's tmpdir is a symlink into /private.
	const repo = realpathSync(staleDirtyWorktree(0));
	const file = path.join(repo, "..", "done.json");
	markSessionDone("s1", file, Date.now() - ago);
	const dir = path.join(repo, ".worktrees/w");
	const pass = (open: { sessionId?: string; cwd?: string }[] = []) =>
		removeDoneWorktrees({
			file,
			open,
			worktreeOf: async (id) => (id === "s1" || id === "s2" ? dir : null),
			remove: async (r, name) =>
				execFileSync("bash", [SCRIPT, "--only", name, "--force", r], {
					encoding: "utf8",
				}).startsWith("remove"),
		});
	const entry = () => JSON.parse(readFileSync(file, "utf8")).s1;
	return { repo, dir, file, pass, entry };
}

test("a Done session's worktree goes after the grace, and Resume brings it back", async () => {
	const { repo, dir, file, pass, entry } = doneSession();
	expect(await pass()).toEqual([dir]);
	expect(existsSync(dir)).toBe(false);
	expect(git(repo, "branch", "--list", "w")).toContain("w");
	expect(entry().removed).toEqual({
		repo,
		dir,
		rev: "w",
		saved: "refs/pruned/w",
	});
	// A second pass has nothing left to do.
	expect(await pass()).toEqual([]);

	await reviveDoneWorktree("s1", file);
	expect(git(dir, "branch", "--show-current")).toBe("w");
	expect(readFileSync(path.join(dir, "a"), "utf8")).toBe("changed\n");
	expect(readFileSync(path.join(dir, "notes.md"), "utf8")).toBe("my notes\n");
	expect(git(dir, "status", "--porcelain")).toBe("M a\n?? notes.md");
	expect(entry()).toBeUndefined();
});

test("a Done session's worktree stays within the grace, when undone, shared or locked", async () => {
	const fresh = doneSession(DONE_GRACE_MS - 60_000);
	expect(await fresh.pass()).toEqual([]);
	expect(existsSync(fresh.dir)).toBe(true);
	// Undo or Resume before the hour is up: it is not Done any more.
	await reviveDoneWorktree("s1", fresh.file);
	expect(fresh.entry()).toBeUndefined();

	// Back on the board with no word from the window.
	const back = doneSession();
	expect(await back.pass([{ sessionId: "s1" }])).toEqual([]);
	expect(back.entry()).toBeUndefined();
	expect(await back.pass()).toEqual([]);
	expect(existsSync(back.dir)).toBe(true);

	// Another session on the board works there: kept, and asked again later.
	const shared = doneSession();
	expect(await shared.pass([{ sessionId: "s2" }])).toEqual([]);
	expect(await shared.pass([{ cwd: `${shared.dir}/src` }])).toEqual([]);
	expect(existsSync(shared.dir)).toBe(true);
	expect(await shared.pass()).toEqual([shared.dir]);

	const locked = doneSession();
	git(locked.repo, "worktree", "lock", ".worktrees/w");
	expect(await locked.pass()).toEqual([]);
	expect(existsSync(locked.dir)).toBe(true);
	// Four repos and a dozen git calls: past bun's 5s default on a busy CI box.
}, 30_000);

test("Done never removes the main checkout or a worktree made outside .worktrees", async () => {
	const { repo, file } = doneSession();
	const beside = path.join(repo, "..", "beside");
	git(repo, "worktree", "add", "-q", "-b", "b", beside, "origin/main");
	for (const dir of [repo, beside]) {
		markSessionDone("s3", file, Date.now() - DONE_GRACE_MS - 1);
		const removed = await removeDoneWorktrees({
			file,
			open: [{ sessionId: "s1" }],
			worktreeOf: async () => dir,
			remove: async () => {
				throw new Error("must not be asked");
			},
		});
		expect(removed).toEqual([]);
		expect(existsSync(dir)).toBe(true);
	}
});

test("a packaged install with no checkout prunes with the script it ships", () => {
	const resources = mkdtempSync(path.join(tmpdir(), "resources-"));
	const shipped = path.join(resources, "resources/scripts/prune-worktrees.sh");
	mkdirSync(path.dirname(shipped), { recursive: true });
	copyFileSync(SCRIPT, shipped);
	const saved = {
		packaged: app.isPackaged,
		resources: process.resourcesPath,
		repo: process.env.ODIN_REPO_DIR,
		config: process.env.ODIN_CONFIG_PATH,
	};
	Object.assign(app, { isPackaged: true });
	Object.assign(process, { resourcesPath: resources });
	delete process.env.ODIN_REPO_DIR;
	process.env.ODIN_CONFIG_PATH = path.join(resources, "none.json");
	try {
		expect(pruneScript()).toBe(shipped);
	} finally {
		Object.assign(app, { isPackaged: saved.packaged });
		Object.assign(process, { resourcesPath: saved.resources });
		if (saved.repo !== undefined) process.env.ODIN_REPO_DIR = saved.repo;
		if (saved.config === undefined) delete process.env.ODIN_CONFIG_PATH;
		else process.env.ODIN_CONFIG_PATH = saved.config;
	}
});
