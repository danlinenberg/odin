import { accessSync, constants, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import {
	execWithShellEnv,
	getProcessEnvWithShellPath,
} from "lib/trpc/routers/workspaces/utils/shell-env";

/** Whether `path` is in a checkout, read off the disk: Git itself may be missing. */
export function inGitRepo(path: string): boolean {
	for (let dir = path; ; dir = dirname(dir)) {
		if (existsSync(join(dir, ".git"))) return true;
		if (dirname(dir) === dir) return false;
	}
}

/**
 * The first runnable `name` on PATH. Node's own lookup stops at the first
 * entry it can't run (EPERM) instead of trying the next folder, so an
 * unreadable copy early on PATH would hide Odin's bundled one at the end.
 */
export function findOnPath(
	name: string,
	path: string,
	platform: NodeJS.Platform = process.platform,
): string | null {
	const win = platform === "win32";
	for (const dir of path.split(win ? ";" : ":").filter(Boolean)) {
		const bin = join(dir, win ? `${name}.exe` : name);
		try {
			accessSync(bin, constants.X_OK);
			return bin;
		} catch {}
	}
	return null;
}

type Run = (cmd: string, args: string[]) => Promise<{ stdout: string }>;

/**
 * Whether Git runs here, without starting what may not be Git: on a Mac with
 * no Command Line Tools /usr/bin/git is Apple's stub, and running it opens
 * their installer. `xcode-select -p` only prints where the tools are.
 */
export async function gitState(
	path: string,
	platform: NodeJS.Platform = process.platform,
	run: Run = (cmd, args) => execWithShellEnv(cmd, args, { timeout: 4000 }),
): Promise<"ready" | "missing" | "unknown"> {
	const bin = findOnPath("git", path, platform);
	if (!bin) return "missing";
	if (platform === "darwin" && bin === "/usr/bin/git")
		return run("/usr/bin/xcode-select", ["-p"]).then(
			({ stdout }) =>
				existsSync(join(stdout.trim(), "usr/bin/git")) ? "ready" : "missing",
			// It ran and said no; killed by the time limit, it said nothing.
			(error: { code?: unknown }) =>
				typeof error.code === "number" ? "missing" : "unknown",
		);
	return run(bin, ["--version"]).then(
		() => "ready",
		(error) =>
			/xcode-select|No developer tools were found/.test(String(error))
				? "missing"
				: "unknown",
	);
}

/**
 * gitState for this computer. A Git installed while Odin runs is not on the
 * PATH Windows gave Odin at its start, so its folder is added here.
 */
export async function readGitState() {
	const dir = join(process.env.ProgramFiles ?? "C:\\Program Files", "Git\\cmd");
	const env = await getProcessEnvWithShellPath();
	const state = await gitState(env.PATH ?? "");
	if (
		state !== "missing" ||
		process.platform !== "win32" ||
		!existsSync(join(dir, "git.exe"))
	)
		return state;
	process.env.PATH = `${process.env.PATH};${dir}`;
	return "ready";
}
