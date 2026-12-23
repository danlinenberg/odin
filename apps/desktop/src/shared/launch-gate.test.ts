import { describe, expect, it } from "bun:test";
import {
	claimedCheckout,
	launchBlocker,
	pickClusterHost,
	remoteFrozenReason,
	remoteLaunchBlocker,
	sessionInFlight,
} from "./launch-gate";
import { DEFAULT_LAUNCH_LIMITS, type MachineLoadInput } from "./machine-load";
import type { Pane } from "./tabs-types";

const ODIN = "/Users/dan/dev/odin";

/** A snapshot with the whole machine at `hostCpu` percent and no agents. */
const snapshot = (hostCpu: number): MachineLoadInput => ({
	host: {
		cpuCoreCount: 12,
		cpuUsagePercent: hostCpu,
		memoryUsagePercent: 50,
		totalMemory: 64 * 1024 ** 3,
		availableMemory: 16 * 1024 ** 3,
	},
	totalCpu: 0,
	totalMemory: 0,
	workspaces: [],
});

const pane = (p: Partial<Pane>) => p as Pane;

describe("launchBlocker", () => {
	it("clears a launch on a quiet machine", () => {
		expect(launchBlocker(snapshot(10), [], "/tmp/repo", ODIN)).toBeNull();
	});

	it("holds a launch when the Mac is flat out", () => {
		expect(launchBlocker(snapshot(95), [], "/tmp/repo", ODIN)).toBe(
			"this computer is at 95% CPU",
		);
	});

	it("holds a launch once the working-session cap is reached", () => {
		const limits = {
			hostCpuPercent: 70,
			minFreeMemoryGb: 2,
			minFreeDiskGb: 10,
			maxWorkingAgents: 2,
		};
		const busy = [
			pane({ id: "a", status: "working", name: "a" }),
			pane({ id: "b", status: "working", name: "b" }),
			pane({ id: "c", status: "permission", name: "c" }),
		];
		expect(launchBlocker(snapshot(10), busy, "", ODIN, limits)).toBe(
			"2 sessions are already working (limit 2)",
		);
		// Huginn isn't a session: his working pane takes no slot.
		const huginn = pane({ id: "h", status: "working", odinTags: ["question"] });
		expect(
			launchBlocker(snapshot(10), [huginn, ...busy.slice(1)], "", ODIN, limits),
		).toBeNull();
		// Nor is a session on the remote host: it runs on the host's CPU.
		const remote = pane({ id: "r", status: "working", odinRemote: "host" });
		expect(
			launchBlocker(snapshot(10), [remote, ...busy.slice(1)], "", ODIN, limits),
		).toBeNull();
		// Waiting on you doesn't count, and 0 turns the cap off.
		expect(
			launchBlocker(snapshot(10), busy.slice(1), "", ODIN, limits),
		).toBeNull();
		expect(
			launchBlocker(snapshot(10), busy, "", ODIN, {
				...limits,
				maxWorkingAgents: 0,
			}),
		).toBeNull();
	});

	it("holds a second agent out of Odin's own checkout", () => {
		const held = [
			pane({ id: "a", status: "working", initialCwd: ODIN, name: "x" }),
		];
		expect(launchBlocker(snapshot(10), held, ODIN, ODIN)).toBe(
			'waiting for "x" to finish in Odin\'s checkout',
		);
		// Another repo is unaffected - the gate is about the one checkout.
		expect(launchBlocker(snapshot(10), held, "/tmp/repo", ODIN)).toBeNull();
	});

	it("holds a second agent out of any repo's checkout", () => {
		const held = [
			pane({ id: "a", status: "working", odinCwd: "/tmp/repo", name: "x" }),
		];
		expect(launchBlocker(snapshot(10), held, "/tmp/repo", ODIN)).toBe(
			'waiting for "x" to finish in the repo checkout',
		);
		expect(launchBlocker(snapshot(10), held, "/tmp/other", ODIN)).toBeNull();
	});

	it("lets agents share a checkout when one-per-checkout is off", () => {
		const held = [
			pane({ id: "a", status: "working", odinCwd: "/tmp/repo", name: "x" }),
		];
		expect(
			launchBlocker(snapshot(10), held, "/tmp/repo", ODIN, {
				...DEFAULT_LAUNCH_LIMITS,
				oneSessionPerCheckout: false,
			}),
		).toBeNull();
	});

	it("lets a queued Odin task through once the one ahead finishes", () => {
		const done = [
			pane({ id: "a", status: "review", initialCwd: ODIN, name: "x" }),
		];
		expect(launchBlocker(snapshot(10), done, ODIN, ODIN)).toBeNull();
	});
});

describe("sessionInFlight", () => {
	const REPO = "/Users/dan/dev/acme";
	const working = (over: Partial<Pane>): Pane =>
		pane({
			id: "p1",
			name: "session",
			status: "working",
			odinCwd: REPO,
			...over,
		});

	it("finds the agent currently working in the checkout", () => {
		expect(
			sessionInFlight([working({ odinTaskTitle: "Fix it" })], REPO, ODIN),
		).toEqual({ paneId: "p1", title: "Fix it" });
	});

	// Stopped to ask permission is still mid-run: it owns the tree.
	it("counts a session parked on a permission prompt", () => {
		expect(
			sessionInFlight([working({ status: "permission" })], REPO, ODIN),
		).not.toBeNull();
	});

	it("ignores sessions that have stopped", () => {
		for (const over of [
			{ status: "review" },
			{ status: "idle" },
			{ status: "failed" },
			{ completed: true },
		] as Partial<Pane>[])
			expect(sessionInFlight([working(over)], REPO, ODIN)).toBeNull();
	});

	it("counts nested paths, and nothing merely sharing a prefix", () => {
		const held = [working({})];
		expect(sessionInFlight(held, `${REPO}/.worktrees/x`, ODIN)).not.toBeNull();
		expect(sessionInFlight(held, `${REPO}-old`, ODIN)).toBeNull();
		expect(
			sessionInFlight([working({ odinCwd: `${REPO}/apps/x` })], REPO, ODIN),
		).not.toBeNull();
	});

	// Opening a session's terminal clears initialCwd; odinCwd survives it.
	it("goes by where the session was launched, not where it wandered", () => {
		expect(
			sessionInFlight(
				[working({ initialCwd: undefined, odinCwd: REPO, cwd: "/tmp" })],
				REPO,
				ODIN,
			),
		).not.toBeNull();
	});

	// A feed session started in the workspace folder never claimed a checkout,
	// so it holds nothing - not its folder, not the repos under it.
	it("ignores a session with no claimed checkout outside Odin", () => {
		const feed = [
			working({ odinCwd: undefined, initialCwd: "/Users/dan/dev" }),
		];
		expect(sessionInFlight(feed, "/Users/dan/dev", ODIN)).toBeNull();
		expect(sessionInFlight(feed, REPO, ODIN)).toBeNull();
	});

	// Sessions from before odinCwd, in Odin: the launch cwd still counts.
	it("counts a pre-odinCwd session launched inside Odin", () => {
		const old = [
			working({ odinCwd: undefined, initialCwd: ODIN, cwd: "/tmp" }),
		];
		expect(sessionInFlight(old, ODIN, ODIN)).not.toBeNull();
	});

	// Sessions from before odinCwd: the #odin tag stamped at launch is left.
	it("counts an #odin session whose cwd has been forgotten", () => {
		const held = [working({ odinCwd: undefined, odinTags: ["odin"] })];
		expect(sessionInFlight(held, ODIN, ODIN)).not.toBeNull();
		expect(sessionInFlight(held, REPO, ODIN)).toBeNull();
		expect(sessionInFlight(held, ODIN, null)).toBeNull();
	});

	it("blocks nothing without a cwd to compare", () => {
		expect(
			sessionInFlight([working({ odinCwd: undefined })], REPO, ODIN),
		).toBeNull();
		expect(sessionInFlight([working({})], "", ODIN)).toBeNull();
	});
});

describe("claimedCheckout", () => {
	it("claims the repo a launch was aimed at", () => {
		expect(claimedCheckout("/r/app", "/Users/dan/dev", ODIN)).toBe("/r/app");
	});

	it("claims nothing for a feed launch into the workspace folder", () => {
		expect(claimedCheckout(undefined, "/Users/dan/dev", ODIN)).toBe("");
		// …including a resume that hands the workspace folder back as repoPath.
		expect(claimedCheckout("/Users/dan/dev", "/Users/dan/dev", ODIN)).toBe("");
	});

	it("still claims Odin when the workspace is Odin's checkout", () => {
		expect(claimedCheckout(undefined, ODIN, ODIN)).toBe(ODIN);
	});
});

describe("remoteLaunchBlocker", () => {
	const reading = (memAvailableMb: number, load1: number, at = 0) => ({
		instanceId: "i-1",
		memAvailableMb,
		memTotalMb: 32_000,
		load1,
		cores: 8,
		at,
	});

	it("holds a launch on a host low on memory or busy, and only on a fresh reading", () => {
		expect(
			remoteLaunchBlocker(reading(20_000, 2), "odin-remote", 0),
		).toBeNull();
		expect(remoteLaunchBlocker(reading(3174, 2), "odin-remote", 0)).toBe(
			"odin-remote has 3.1 GB free",
		);
		expect(remoteLaunchBlocker(reading(20_000, 9.21), "odin-remote", 0)).toBe(
			"odin-remote is busy (load 9.2 on 8 cores)",
		);
		expect(
			remoteLaunchBlocker(reading(3174, 2), "odin-remote", 3 * 60_000),
		).toBeNull();
		expect(remoteLaunchBlocker(null, "odin-remote", 0)).toBeNull();
	});

	it("holds a machine reached over SSH by its CPU share, not its load", () => {
		expect(
			remoteLaunchBlocker({ ...reading(20_000, 99), cpuPercent: 13 }, "box", 0),
		).toBeNull();
		expect(
			remoteLaunchBlocker({ ...reading(20_000, 1), cpuPercent: 91 }, "box", 0),
		).toBe("box is busy (CPU 91%)");
		expect(
			remoteLaunchBlocker(
				{ ...reading(20_000, 1), cpuPercent: 13, diskFreeGb: 9 },
				"box",
				0,
			),
		).toBe("box has only 9 GB of disk free");
		expect(remoteLaunchBlocker(reading(3174, 1), "box", 0)).toBe(
			"box has 3.1 GB free",
		);
	});

	it("holds a launch on a host short of disk", () => {
		expect(
			remoteLaunchBlocker(
				{ ...reading(20_000, 2), diskFreeGb: 12.7 },
				"odin-remote",
				0,
			),
		).toBe("odin-remote has only 12 GB of disk free");
		expect(
			remoteLaunchBlocker(
				{ ...reading(20_000, 2), diskFreeGb: 300 },
				"odin-remote",
				0,
			),
		).toBeNull();
	});
});

describe("remoteFrozenReason", () => {
	const reading = (memAvailableMb: number) => ({
		instanceId: "i-1",
		at: 1000,
		memAvailableMb,
		memTotalMb: 32000,
		load1: 1,
		cores: 8,
	});
	it("names a host with no memory left, and stays quiet otherwise", () => {
		expect(remoteFrozenReason(reading(0), "box", 1000)).toContain(
			"box is out of memory",
		);
		expect(remoteFrozenReason(reading(3000), "box", 1000)).toBeNull();
		expect(
			remoteFrozenReason(reading(0), "box", 1000 + 10 * 60_000),
		).toBeNull();
	});
});

describe("pickClusterHost", () => {
	const now = 1_000_000;
	const a = { name: "a", instanceId: "i-a" };
	const b = { name: "b", instanceId: "i-b" };
	const c = { name: "c", instanceId: "i-c" };
	const reading = (instanceId: string, freeGb: number, load1 = 1) => ({
		instanceId,
		at: now,
		memAvailableMb: freeGb * 1024,
		memTotalMb: 32 * 1024,
		load1,
		cores: 8,
	});

	it("starts on the host with the most free memory", () => {
		expect(
			pickClusterHost([a, b], [reading("i-a", 10), reading("i-b", 20)], now),
		).toEqual({ host: b, reason: null });
	});

	it("skips a host that would make the launch wait", () => {
		expect(
			pickClusterHost(
				[a, b],
				[reading("i-a", 10), reading("i-b", 20, 30)],
				now,
			),
		).toEqual({ host: a, reason: null });
	});

	it("skips a host short of disk, even with the most free memory", () => {
		expect(
			pickClusterHost(
				[a, b],
				[{ ...reading("i-a", 20), diskFreeGb: 5 }, reading("i-b", 10)],
				now,
			),
		).toEqual({ host: b, reason: null });
	});

	it("puts a host with no reading after the ones with a reading", () => {
		expect(
			pickClusterHost([a, b, c], [null, reading("i-b", 9), null], now),
		).toEqual({ host: b, reason: null });
		expect(pickClusterHost([a, c], [null, null], now)).toEqual({
			host: a,
			reason: null,
		});
	});

	it("waits only when every host is full, and says why for each", () => {
		const picked = pickClusterHost(
			[a, b],
			[reading("i-a", 2), reading("i-b", 3)],
			now,
		);
		expect(picked?.host).toBe(a);
		expect(picked?.reason).toBe("a has 2.0 GB free; b has 3.0 GB free");
	});

	it("is null with no hosts", () => {
		expect(pickClusterHost([], [], now)).toBeNull();
	});
});
