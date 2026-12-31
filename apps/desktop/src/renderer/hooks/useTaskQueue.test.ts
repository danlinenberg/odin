import { describe, expect, test } from "bun:test";
import { useTabsStore } from "renderer/stores/tabs/store";
import type { Pane } from "renderer/stores/tabs/types";
import { launchBlocker } from "shared/launch-gate";
import {
	DEFAULT_LAUNCH_LIMITS,
	type MachineLoadInput,
} from "shared/machine-load";
import {
	addToQueuedHostPrompt,
	hostReadSinceStart,
	livePanes,
	MAC_START_GAP_MS,
	macPaceBlocker,
	markStarted,
	moveQueuedToMac,
	QUEUE_POLL,
	startQueuedPane,
} from "./useTaskQueue";

const odin = "/Users/me/odin";
const pane = (id: string, extra: Partial<Pane> = {}) =>
	({ id, tabId: "t", type: "terminal", name: id, ...extra }) as Pane;

test("a cloud-only team's task waiting for the host never starts here", async () => {
	const waiting = pane("w", {
		odinQueued: {
			reason: "full",
			remote: { prompt: "Fix it" },
		} as Pane["odinQueued"],
	});
	useTabsStore.setState({
		tabs: [{ id: "t", workspaceId: "ws" }] as never,
		panes: { w: waiting },
	});
	for (const [rule, why] of [
		["yes", "remote computer"],
		["unknown", "remote computer"],
		["no-github", "Connect GitHub first"],
	]) {
		const client = { remoteHost: { cloudOnly: { query: async () => rule } } };
		await expect(moveQueuedToMac(client as never, waiting)).rejects.toThrow(
			why,
		);
	}
	useTabsStore.setState({ tabs: [], panes: {} });
});

describe("livePanes", () => {
	test("a card left 'working' by a restart no longer holds the queue", () => {
		const panes = {
			ghost: pane("ghost", { status: "working", odinCwd: odin }),
			queued: pane("queued", { odinCwd: odin }),
		};
		const idle: MachineLoadInput = {
			host: {
				cpuCoreCount: 12,
				cpuUsagePercent: 10,
				memoryUsagePercent: 50,
				totalMemory: 64 * 1024 ** 3,
				availableMemory: 16 * 1024 ** 3,
			},
			totalCpu: 0,
			totalMemory: 0,
			workspaces: [],
		};
		const limits = { ...DEFAULT_LAUNCH_LIMITS, maxWorkingAgents: 1 };
		expect(
			launchBlocker(idle, Object.values(panes), odin, odin, limits),
		).not.toBeNull();
		const live = livePanes(panes, [{ sessionId: "ghost", isAlive: false }]);
		expect(launchBlocker(idle, live, odin, odin, limits)).toBeNull();
	});
});

describe("start pacing", () => {
	const freeGb = (gb: number): MachineLoadInput => ({
		host: {
			cpuCoreCount: 12,
			cpuUsagePercent: 10,
			memoryUsagePercent: 50,
			totalMemory: 64 * 1024 ** 3,
			availableMemory: gb * 1024 ** 3,
		},
		totalCpu: 0,
		totalMemory: 0,
		workspaces: [],
	});
	const limits = DEFAULT_LAUNCH_LIMITS;

	test("a tight Mac starts one, then waits for it to show up", () => {
		const t = 1_000_000;
		expect(macPaceBlocker(freeGb(5), limits, t)).toBeNull();
		expect(macPaceBlocker(freeGb(5), limits, t + 300)).not.toBeNull();
		expect(macPaceBlocker(freeGb(5), limits, t + MAC_START_GAP_MS)).toBeNull();
	});

	test("a roomy Mac starts back-to-back clicks at once, up to its free memory", () => {
		const t = 2_000_000;
		// 2 GB floor, 2 GB a session: 9 GB free fits three unseen starts.
		expect(macPaceBlocker(freeGb(9), limits, t)).toBeNull();
		expect(macPaceBlocker(freeGb(9), limits, t + 100)).toBeNull();
		expect(macPaceBlocker(freeGb(9), limits, t + 200)).toBeNull();
		expect(macPaceBlocker(freeGb(9), limits, t + 300)).not.toBeNull();
	});

	test("an unmeasured reading paces as before", () => {
		const t = 3_000_000;
		expect(macPaceBlocker(freeGb(0), limits, t)).toBeNull();
		expect(macPaceBlocker(freeGb(0), limits, t + 300)).not.toBeNull();
	});

	test("a host start waits for a reading taken after the last one", () => {
		markStarted("host", 5_000);
		expect(hostReadSinceStart(4_000)).toBe(false);
		expect(hostReadSinceStart(6_000)).toBe(true);
		// No reading to be had lets it through, as a failed read does.
		expect(hostReadSinceStart(null)).toBe(true);
	});
});

describe("QUEUE_POLL", () => {
	test("keeps polling while Odin isn't the focused app", async () => {
		const { focusManager, QueryClient, QueryObserver } = await import(
			"@tanstack/react-query"
		);
		focusManager.setFocused(false);
		const client = new QueryClient();
		let fetches = 0;
		const observer = new QueryObserver(client, {
			queryKey: ["queue-poll"],
			queryFn: () => ++fetches,
			...QUEUE_POLL,
			refetchInterval: 10,
		});
		const stop = observer.subscribe(() => {});
		// Until it polled, not for a set time: a busy CI runner fires timers late.
		const deadline = Date.now() + 5000;
		while (fetches <= 2 && Date.now() < deadline)
			await new Promise((resolve) => setTimeout(resolve, 5));
		stop();
		client.clear();
		focusManager.setFocused(undefined);
		expect(fetches).toBeGreaterThan(2);
	});
});

describe("startQueuedPane", () => {
	test("Start now and the queue's tick start a pane once", async () => {
		const { useTabsStore } = await import("renderer/stores/tabs/store");
		const queued = pane("q", {
			odinQueued: { command: "claude --session-id s", reason: "busy" },
		});
		useTabsStore.setState({
			tabs: [{ id: "t", workspaceId: "w" }] as never,
			panes: { q: queued },
		});
		const calls: string[] = [];
		const client = {
			terminal: {
				kill: {
					mutate: async () => {
						calls.push("kill");
					},
				},
				createOrAttach: {
					mutate: async () => {
						await new Promise((resolve) => setTimeout(resolve, 10));
						calls.push("spawn");
					},
				},
			},
		} as never;
		await Promise.all([
			startQueuedPane(client, queued),
			startQueuedPane(client, queued),
		]);
		// Started already: a later tick holding the old pane leaves it alone.
		await startQueuedPane(client, queued);
		expect(calls).toEqual(["kill", "spawn"]);
		expect(useTabsStore.getState().panes.q?.odinQueued).toBeUndefined();
	});
});

describe("addToQueuedHostPrompt", () => {
	test("a reply to a card waiting for the host joins its prompt and stays on the host", () => {
		const remote = {
			pane: "s1",
			repoPath: null,
			claudeArgs: "--session-id s1",
			prompt: "Task: fix it",
		};
		useTabsStore.setState({
			panes: {
				host: pane("host", {
					odinQueued: { command: "ssh", reason: "busy", remote },
				}),
				mac: pane("mac", { odinQueued: { command: "claude", reason: "busy" } }),
			},
		});
		expect(addToQueuedHostPrompt("host", "and this")).toBe(true);
		expect(addToQueuedHostPrompt("mac", "and this")).toBe(false);
		const queued = useTabsStore.getState().panes.host?.odinQueued;
		expect(queued?.remote?.prompt).toBe("Task: fix it\n\nand this");
		expect(queued?.here).toBeUndefined();
	});
});
