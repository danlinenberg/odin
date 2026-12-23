import { HOST_FROZEN_FREE_MB, type HostLoadReading } from "./host-load";
import {
	BUSY_HOST_CPU_PERCENT,
	type LaunchLimits,
	type MachineLoadInput,
	machineLoad,
} from "./machine-load";
import { CROW_TAG, isOdinCwd } from "./odin-tags";
import type { Pane } from "./tabs-types";

/**
 * Statuses that mean an agent is live in its checkout: running, or stopped
 * mid-run waiting for you to approve something. Both still own the tree.
 * `review` and `idle` don't - the agent has stopped, and holding a launch
 * until the board is tidy would mean holding it until you tidy the board.
 */
const OWNS_ITS_CHECKOUT = new Set(["working", "permission"]);

/**
 * One path inside the other - the same checkout. Odin's `.worktrees/` lives
 * inside it, and a launch into `repo/apps/x` still edits `repo`.
 */
function sameCheckout(a: string, b: string): boolean {
	return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

/**
 * The checkout a launch claims while its agent works, or "" for none.
 *
 * A launch aimed at a repo claims it. A feed launch (Slack, Jira, PRs,
 * automations) runs in the workspace folder - a parent like `~/dev` that the
 * agent starts in, not the tree it edits - so it claims nothing: gating it
 * would queue every feed session behind every other one, and nesting would
 * lock every repo under that folder. Odin's own checkout is the exception, as
 * it always was.
 */
export function claimedCheckout(
	repoPath: string | undefined,
	worktreePath: string,
	odinRepoPath: string | null | undefined,
): string {
	// A resume passes the old cwd back as repoPath: the workspace folder is
	// still the workspace folder when it arrives that way.
	if (repoPath && repoPath !== worktreePath) return repoPath;
	return isOdinCwd(worktreePath, odinRepoPath) ? worktreePath : "";
}

/**
 * The checkout a session holds. `odinCwd` is stamped at launch and survives
 * opening a terminal, which clears `initialCwd`. Sessions from before it are
 * only known for Odin: the #odin tag, or a launch cwd inside Odin's checkout.
 * The launch cwd, not `pane.cwd`, is the checkout - an agent that cds into
 * /tmp mid-run still holds the tree it started in.
 */
function heldCheckout(pane: Pane, odinRepoPath: string | null | undefined) {
	if (pane.odinCwd) return pane.odinCwd;
	if (!odinRepoPath) return "";
	if (pane.odinTags?.includes("odin")) return odinRepoPath;
	const launched = pane.initialCwd ?? pane.cwd ?? "";
	return isOdinCwd(launched, odinRepoPath) ? launched : "";
}

/**
 * The session already working in the checkout `cwd` is in, if there is one.
 *
 * Two agents in one checkout edit each other's files, and each one's
 * `git status` is the other one's mess. One at a time, then - in every repo.
 */
export function sessionInFlight(
	panes: Pane[],
	cwd: string,
	odinRepoPath: string | null | undefined,
): { paneId: string; title: string } | null {
	if (!cwd) return null;
	const held = panes.find((pane) => {
		if (pane.completed || !OWNS_ITS_CHECKOUT.has(pane.status ?? ""))
			return false;
		const theirs = heldCheckout(pane, odinRepoPath);
		return !!theirs && sameCheckout(theirs, cwd);
	});
	return held
		? { paneId: held.id, title: held.odinTaskTitle ?? held.name }
		: null;
}

/** "Odin's checkout" for Odin, the folder name for everything else. */
function checkoutName(cwd: string, odinRepoPath: string | null | undefined) {
	return isOdinCwd(cwd, odinRepoPath)
		? "Odin's checkout"
		: `the ${cwd.split("/").filter(Boolean).pop() ?? cwd} checkout`;
}

/**
 * Is it safe to start another agent right now, and if not, why not.
 *
 * Two gates, one answer: the Mac has to have room, and a checkout takes one
 * agent at a time (two agents in one tree hand each other a dirty tree).
 *
 * Neither gate refuses a launch - the card is created either way and waits in
 * Idle under "Queued" until this returns null. Blocking the launch instead
 * meant the task you asked for existed nowhere until it started.
 */
export function launchBlocker(
	snapshot: MachineLoadInput,
	panes: Pane[],
	cwd: string,
	odinRepoPath: string | null | undefined,
	limits?: LaunchLimits,
): string | null {
	const load = machineLoad(snapshot, limits);
	if (load.busy) return load.reason;
	// Huginn isn't a session: he takes no slot and holds no checkout. Neither
	// does a session on the remote host: it runs on the host's CPU, in its
	// own worktree there.
	panes = panes.filter(
		(pane) => !pane.odinTags?.includes(CROW_TAG) && !pane.odinRemote,
	);
	// Only "working" counts: a session stopped on a permission prompt costs
	// the Mac nothing until you answer it.
	const cap = limits?.maxWorkingAgents ?? 0;
	const working = panes.filter(
		(pane) => !pane.completed && pane.status === "working",
	).length;
	if (cap > 0 && working >= cap)
		return `${working} sessions are already working (limit ${cap})`;
	if (limits?.oneSessionPerCheckout === false) return null;
	const held = sessionInFlight(panes, cwd, odinRepoPath);
	return held
		? `waiting for "${held.title}" to finish in ${checkoutName(cwd, odinRepoPath)}`
		: null;
}

/** A host reading older than this says nothing about the host now. */
export const HOST_LOAD_FRESH_MS = 2 * 60_000;

/** Free memory, as a share of the host's, below which a launch there waits. */
export const MIN_HOST_FREE_MEMORY_SHARE = 0.25;

/**
 * Free disk in GB below which a launch on a remote host waits: where the top
 * bar turns the host amber. Each session adds a worktree and its installs, so
 * a cluster sends new sessions to a host with room instead.
 */
export const MIN_HOST_FREE_DISK_GB = 30;

/**
 * Is it safe to start another session on the remote host `name`, and if not,
 * why not. Sessions there share one machine: too many ran it out of memory,
 * every session died with it, and SSM stopped answering. A missing or stale
 * reading lets the launch through, as a failed read of this Mac does. A
 * machine reached over SSH (`overSsh`) is shared with other work, and its
 * load average counts tasks waiting on disk: it is held by its measured CPU
 * share, as this Mac is, not by load against cores.
 */
export function remoteLaunchBlocker(
	reading: HostLoadReading | null | undefined,
	name: string,
	now: number,
	overSsh = false,
): string | null {
	if (!reading || now - reading.at > HOST_LOAD_FRESH_MS) return null;
	if (reading.memAvailableMb < reading.memTotalMb * MIN_HOST_FREE_MEMORY_SHARE)
		return `${name} has ${(reading.memAvailableMb / 1024).toFixed(1)} GB free`;
	if (overSsh) {
		if (
			reading.cpuPercent != null &&
			reading.cpuPercent >= BUSY_HOST_CPU_PERCENT
		)
			return `${name} is busy (CPU ${reading.cpuPercent}%)`;
		return null;
	}
	if (reading.load1 > reading.cores)
		return `${name} is busy (load ${reading.load1.toFixed(1)} on ${reading.cores} cores)`;
	if (reading.diskFreeGb != null && reading.diskFreeGb < MIN_HOST_FREE_DISK_GB)
		return `${name} has only ${Math.floor(reading.diskFreeGb)} GB of disk free`;
	return null;
}

/**
 * Why the remote host `name`'s sessions are frozen, or null when they aren't.
 * Out of memory, the kernel spends its time swapping instead of running
 * them: Claude stops drawing and typing seems to do nothing.
 */
export function remoteFrozenReason(
	reading: HostLoadReading | null | undefined,
	name: string,
	now: number,
): string | null {
	if (!reading || now - reading.at > HOST_LOAD_FRESH_MS) return null;
	if (reading.memAvailableMb >= HOST_FROZEN_FREE_MB) return null;
	return `${name} is out of memory (${(reading.memAvailableMb / 1024).toFixed(1)} GB free), so its sessions are frozen and typing does nothing until memory frees. A build using most of it is usually the cause.`;
}

/**
 * Which host of a cluster a new session starts on: the one with the most
 * free memory among those remoteLaunchBlocker lets through. A host with no
 * fresh reading goes after the ones with a reading, in list order (the main
 * host first). `reason` is set only when every host would make it wait.
 */
export function pickClusterHost<
	H extends { name: string; instanceId: string; address?: string | null },
>(
	hosts: H[],
	readings: (HostLoadReading | null | undefined)[],
	now: number,
): { host: H; reason: string | null } | null {
	if (!hosts.length) return null;
	const fresh = (i: number) => {
		const reading = readings[i];
		return reading && now - reading.at <= HOST_LOAD_FRESH_MS ? reading : null;
	};
	const blockers = hosts.map((host, i) =>
		remoteLaunchBlocker(
			readings[i],
			host.name || host.instanceId,
			now,
			Boolean(host.address),
		),
	);
	const open = hosts
		.map((_, i) => i)
		.filter((i) => !blockers[i])
		.sort(
			(a, b) =>
				(fresh(b)?.memAvailableMb ?? -1) - (fresh(a)?.memAvailableMb ?? -1),
		);
	if (open.length) return { host: hosts[open[0]], reason: null };
	return { host: hosts[0], reason: blockers.join("; ") };
}
