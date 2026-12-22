import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { app, Notification, powerMonitor } from "electron";

const run = promisify(execFile);
const EVERY_MS = 2 * 60 * 1000;
// A pull can full-reload the renderer, so it waits until you step away.
const IDLE_SECONDS = 5 * 60;
// A restart makes the whole app vanish and come back, so it waits until you
// are really gone: at 5 minutes, a day of merges read as random crashes.
const RESTART_IDLE_SECONDS = 60 * 60;

/**
 * Code the running main process has already loaded: a renderer hot reload
 * can't bring it in, so the renderer would call procedures the old main
 * process doesn't have ("No query-procedure on path ...").
 */
export const needsRestart = (file: string): boolean =>
	/^(apps\/desktop\/src|packages)\/.*\.tsx?$/.test(file) &&
	!file.startsWith("apps/desktop/src/renderer/") &&
	!/\.test\.tsx?$/.test(file);

/**
 * Fast-forward `repo` to origin/main when it sits on main with no local
 * changes to tracked files. Anything else is left alone: another branch, or
 * work not committed yet. Returns what it did: "restart" is a pull that
 * changed code only a restart loads. Without `mayRestart` such a pull is
 * skipped whole, so the renderer never runs ahead of the main process.
 */
export async function pullMainIfClean(
	repo: string,
	mayRestart: boolean,
): Promise<"pulled" | "restart" | "current" | "skipped"> {
	const git = async (...args: string[]) =>
		(await run("git", ["-C", repo, ...args])).stdout.trim();
	if ((await git("branch", "--show-current")) !== "main") return "skipped";
	if (await git("status", "--porcelain", "--untracked-files=no"))
		return "skipped";
	await git("fetch", "--quiet", "origin", "main");
	if ((await git("rev-list", "--count", "HEAD..origin/main")) === "0")
		return "current";
	const files = await git("diff", "--name-only", "HEAD", "origin/main");
	const restart = files.split("\n").some(needsRestart);
	if (restart && !mayRestart) return "skipped";
	await git("merge", "--ff-only", "--quiet", "origin/main");
	return restart ? "restart" : "pulled";
}

/**
 * A dev Odin runs from a checkout: keep it on the newest main, so a merged PR
 * reaches the app (renderer edits hot-reload; main-process ones restart Odin,
 * open sessions stay live) without a manual git pull. It pulls only while
 * you're idle, since a pull can reload the whole window mid-work, and one that
 * needs a restart only after an hour away.
 */
export function startDevMainPuller(): void {
	if (process.env.NODE_ENV !== "development") return;
	// apps/desktop is two levels below the checkout's root.
	const repo = path.resolve(app.getAppPath(), "../..");
	const tick = () => {
		const idle = powerMonitor.getSystemIdleTime();
		if (idle < IDLE_SECONDS) return;
		return pullMainIfClean(repo, idle >= RESTART_IDLE_SECONDS)
			.then(async (result) => {
				if (result === "current" || result === "skipped") return;
				console.log(`[dev] pulled main in ${repo} (${result})`);
				// Lazy: restart-odin imports main/index, which imports this file.
				if (result !== "restart") return;
				// Stays in Notification Center: the reason, for when you're back.
				new Notification({
					title: "Odin restarted to load new code",
					body: "It pulled main while you were away. Open sessions stayed live.",
				}).show();
				(await import("./restart-odin")).restartOdin();
			})
			.catch((error: unknown) => console.error("[dev] pull main:", error));
	};
	setInterval(tick, EVERY_MS).unref();
	void tick();
}
