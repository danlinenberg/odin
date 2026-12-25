import { afterAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { EventEmitter } from "node:events";
import {
	TERMINAL_ATTACH_CANCELED_MESSAGE,
	TerminalAttachCanceledError,
} from "../errors";
import type { SessionInfo } from "./types";

class MockTerminalHostClient extends EventEmitter {
	createOrAttachCalls: Array<{
		sessionId: string;
		requestId?: string;
		cols?: number;
		rows?: number;
	}> = [];
	cancelCreateOrAttachCalls: Array<{ sessionId: string; requestId: string }> =
		[];
	killCalls: Array<{ sessionId: string; deleteHistory?: boolean }> = [];
	killAllCalls = 0;
	listSessionsIfRunningResult: { sessions: Array<unknown> } | null = {
		sessions: [],
	};
	listSessionsIfRunningError: Error | null = null;

	private pendingCreateOrAttach = new Map<
		string,
		{
			resolve: (value: {
				isNew: boolean;
				snapshot: {
					snapshotAnsi: string;
					rehydrateSequences: string;
					cwd: string | null;
					modes: Record<string, boolean>;
					cols: number;
					rows: number;
					scrollbackLines: number;
				};
				wasRecovered: boolean;
				pid: number | null;
			}) => void;
			reject: (error: Error) => void;
		}
	>();

	private createOrAttachGate: {
		promise: Promise<void>;
		release: () => void;
	} | null = null;

	blockCreateOrAttach() {
		if (this.createOrAttachGate) {
			throw new Error("createOrAttach is already blocked");
		}

		let release!: () => void;
		const promise = new Promise<void>((resolve) => {
			release = resolve;
		});
		this.createOrAttachGate = { promise, release };
	}

	releaseCreateOrAttach() {
		this.createOrAttachGate?.release();
		this.createOrAttachGate = null;
	}

	async kill(params: { sessionId: string; deleteHistory?: boolean }) {
		this.killCalls.push(params);
	}

	async killAll(_params?: object) {
		this.killAllCalls++;
	}

	async createOrAttach(
		params: {
			sessionId: string;
			requestId?: string;
			cols?: number;
			rows?: number;
		},
		signal?: AbortSignal,
	) {
		if (this.createOrAttachGate) {
			await this.createOrAttachGate.promise;
		}
		if (signal?.aborted) {
			throw new TerminalAttachCanceledError();
		}

		this.createOrAttachCalls.push(params);
		return new Promise<{
			isNew: boolean;
			snapshot: {
				snapshotAnsi: string;
				rehydrateSequences: string;
				cwd: string | null;
				modes: Record<string, boolean>;
				cols: number;
				rows: number;
				scrollbackLines: number;
			};
			wasRecovered: boolean;
			pid: number | null;
		}>((resolve, reject) => {
			this.pendingCreateOrAttach.set(params.requestId ?? params.sessionId, {
				resolve,
				reject,
			});
		});
	}

	async cancelCreateOrAttach(params: { sessionId: string; requestId: string }) {
		this.cancelCreateOrAttachCalls.push(params);
		const pending = this.pendingCreateOrAttach.get(params.requestId);
		if (pending) {
			this.pendingCreateOrAttach.delete(params.requestId);
			pending.reject(new Error(TERMINAL_ATTACH_CANCELED_MESSAGE));
		}
		return { success: true as const };
	}

	resolveCreateOrAttach(requestId: string, pid = 123) {
		const pending = this.pendingCreateOrAttach.get(requestId);
		if (!pending) {
			throw new Error(`No pending createOrAttach for ${requestId}`);
		}

		this.pendingCreateOrAttach.delete(requestId);
		pending.resolve({
			isNew: true,
			wasRecovered: false,
			pid,
			snapshot: {
				snapshotAnsi: "",
				rehydrateSequences: "",
				cwd: "/tmp",
				modes: {},
				cols: 80,
				rows: 24,
				scrollbackLines: 0,
			},
		});
	}

	async listSessions() {
		return { sessions: [] };
	}

	shutdownCalls: Array<{ killSessions?: boolean }> = [];
	async shutdownIfRunning(params: { killSessions?: boolean }) {
		this.shutdownCalls.push(params);
		return { wasRunning: true };
	}

	async listSessionsIfRunning() {
		if (this.listSessionsIfRunningError) {
			throw this.listSessionsIfRunningError;
		}
		return this.listSessionsIfRunningResult;
	}

	writes: { sessionId: string; data: string }[] = [];
	writeNoAck(params: { sessionId: string; data: string }) {
		this.writes.push(params);
	}

	resize() {
		return Promise.resolve();
	}

	signal() {
		return Promise.resolve();
	}

	detach() {
		return Promise.resolve();
	}

	clearScrollback() {
		return Promise.resolve();
	}
}

let mockClient = new MockTerminalHostClient();

mock.module("../../terminal-host/client", () => ({
	getTerminalHostClient: () => mockClient,
	disposeTerminalHostClient: () => {},
}));

mock.module("main/lib/analytics", () => ({
	track: () => {},
}));

mock.module("../env", () => ({
	buildTerminalEnv: () => ({}),
	getDefaultShell: () => "/bin/zsh",
}));

// The real one shells out to `gh auth token`, which delays the daemon dispatch
// past the tick these tests wait for, and hands a test the machine's token.
// Spread the rest so github-token.test.ts keeps the real module.
const realGithubToken = await import("../../github-token");
mock.module("../../github-token", () => ({
	...realGithubToken,
	githubCliToken: async () => null,
}));

mock.module("main/lib/app-state", () => ({
	appState: { data: null },
}));

mock.module("main/lib/local-db", () => ({
	localDb: {
		select: () => ({
			from: () => ({
				all: () => [],
				get: () => undefined,
			}),
		}),
	},
}));

mock.module("@odin/local-db", () => ({
	workspaces: { id: "id" },
}));

mock.module("../port-manager", () => ({
	portManager: {
		upsertSession: () => {},
		unregisterSession: () => {},
		checkOutputForHint: () => {},
	},
}));

mock.module("./history-manager", () => ({
	HistoryManager: class {
		cleanupHistory() {
			return Promise.resolve();
		}

		cleanup() {
			return Promise.resolve();
		}

		forceCloseAll() {
			return Promise.resolve();
		}

		initHistoryWriter() {
			return Promise.resolve();
		}

		writeToHistory() {}

		closeHistoryWriter() {}

		closeAllSync() {}

		reset() {
			return Promise.resolve();
		}
	},
}));

const { DaemonTerminalManager, holdKeyWorker } = await import(
	"./daemon-manager"
);

describe("DaemonTerminalManager kill tracking", () => {
	beforeEach(() => {
		mockClient = new MockTerminalHostClient();
	});

	afterAll(() => {
		mock.restore();
	});

	it("waits for daemon exit and labels killed sessions", async () => {
		const manager = new DaemonTerminalManager();
		const paneId = "pane-kill-1";
		const sessions = (
			manager as unknown as { sessions: Map<string, SessionInfo> }
		).sessions;
		sessions.set(paneId, {
			paneId,
			workspaceId: "ws-1",
			isAlive: true,
			lastActive: Date.now(),
			cwd: "",
			pid: 123,
			cols: 80,
			rows: 24,
		});

		let exitReason: string | undefined;
		manager.on(`exit:${paneId}`, (_exitCode, _signal, reason) => {
			exitReason = reason;
		});

		await manager.kill({ paneId });
		expect(exitReason).toBeUndefined();

		mockClient.emit("exit", paneId, 0, 15);
		expect(exitReason).toBe("killed");
		expect(mockClient.killCalls.length).toBe(1);
	});

	it("labels exit as killed even if session is missing", async () => {
		const manager = new DaemonTerminalManager();
		const paneId = "pane-kill-2";

		let exitReason: string | undefined;
		manager.on(`exit:${paneId}`, (_exitCode, _signal, reason) => {
			exitReason = reason;
		});

		await manager.kill({ paneId });
		mockClient.emit("exit", paneId, 0, 15);
		expect(exitReason).toBe("killed");
	});

	it("defaults exit reason to exited when no kill tombstone exists", () => {
		const manager = new DaemonTerminalManager();
		const paneId = "pane-exit-1";

		let exitReason: string | undefined;
		manager.on(`exit:${paneId}`, (_exitCode, _signal, reason) => {
			exitReason = reason;
		});

		mockClient.emit("exit", paneId, 0, 15);
		expect(exitReason).toBe("exited");
	});

	it("supersedes older createOrAttach requests for the same pane", async () => {
		const manager = new DaemonTerminalManager();
		const paneId = "pane-attach-1";
		const managerInternals = manager as unknown as {
			daemonSessionIdsHydrated: boolean;
			daemonAliveSessionIds: Set<string>;
		};
		managerInternals.daemonSessionIdsHydrated = true;
		managerInternals.daemonAliveSessionIds = new Set([paneId]);

		const firstPromise = manager.createOrAttach({
			paneId,
			requestId: "req-1",
			tabId: "tab-1",
			workspaceId: "ws-1",
			skipColdRestore: true,
		});
		await new Promise((resolve) => setTimeout(resolve, 0));

		const secondPromise = manager.createOrAttach({
			paneId,
			requestId: "req-2",
			tabId: "tab-1",
			workspaceId: "ws-1",
			skipColdRestore: true,
		});

		await expect(firstPromise).rejects.toThrow(
			TERMINAL_ATTACH_CANCELED_MESSAGE,
		);
		expect(mockClient.cancelCreateOrAttachCalls).toEqual([
			{ sessionId: paneId, requestId: "req-1" },
		]);

		mockClient.resolveCreateOrAttach("req-2", 456);
		await expect(secondPromise).resolves.toMatchObject({
			isNew: true,
			wasRecovered: false,
			snapshot: {
				cwd: "/tmp",
			},
		});
		expect(
			mockClient.createOrAttachCalls.map(({ sessionId, requestId }) => ({
				sessionId,
				requestId,
			})),
		).toEqual([
			{ sessionId: paneId, requestId: "req-1" },
			{ sessionId: paneId, requestId: "req-2" },
		]);
	});

	// A caller with no view of its own (the Odin board reads a pane's screen
	// through createOrAttach) must not carry an invented 80x24 down to the
	// daemon - the host resizes the live PTY to whatever it's handed, which
	// squashed the session the drawer was actually showing.
	it("forwards no dimensions when the caller asked for none", async () => {
		const manager = new DaemonTerminalManager();
		const paneId = "pane-screen-read";
		const managerInternals = manager as unknown as {
			daemonSessionIdsHydrated: boolean;
			daemonAliveSessionIds: Set<string>;
		};
		managerInternals.daemonSessionIdsHydrated = true;
		managerInternals.daemonAliveSessionIds = new Set([paneId]);

		const attach = manager.createOrAttach({
			paneId,
			requestId: "req-screen",
			tabId: "tab-1",
			workspaceId: "ws-1",
			skipColdRestore: true,
		});
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(mockClient.createOrAttachCalls[0]?.cols).toBeUndefined();
		expect(mockClient.createOrAttachCalls[0]?.rows).toBeUndefined();

		mockClient.resolveCreateOrAttach("req-screen", 789);
		await attach;
	});

	it("forwards the dimensions a mounted view measured", async () => {
		const manager = new DaemonTerminalManager();
		const paneId = "pane-mounted-view";
		const managerInternals = manager as unknown as {
			daemonSessionIdsHydrated: boolean;
			daemonAliveSessionIds: Set<string>;
		};
		managerInternals.daemonSessionIdsHydrated = true;
		managerInternals.daemonAliveSessionIds = new Set([paneId]);

		const attach = manager.createOrAttach({
			paneId,
			requestId: "req-mounted-dims",
			tabId: "tab-1",
			workspaceId: "ws-1",
			skipColdRestore: true,
			cols: 161,
			rows: 42,
		});
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(mockClient.createOrAttachCalls[0]?.cols).toBe(161);
		expect(mockClient.createOrAttachCalls[0]?.rows).toBe(42);

		mockClient.resolveCreateOrAttach("req-mounted-dims", 790);
		await attach;
	});

	it("reuses a helper joinPending attach when a request-scoped attach starts later", async () => {
		const manager = new DaemonTerminalManager();
		const paneId = "pane-attach-helper-first";
		const managerInternals = manager as unknown as {
			daemonSessionIdsHydrated: boolean;
			daemonAliveSessionIds: Set<string>;
		};
		managerInternals.daemonSessionIdsHydrated = true;
		managerInternals.daemonAliveSessionIds = new Set([paneId]);

		const helperPromise = manager.createOrAttach({
			paneId,
			tabId: "tab-1",
			workspaceId: "ws-1",
			skipColdRestore: true,
			joinPending: true,
		});
		await new Promise((resolve) => setTimeout(resolve, 0));

		const mountedPromise = manager.createOrAttach({
			paneId,
			requestId: "req-mounted",
			tabId: "tab-1",
			workspaceId: "ws-1",
			skipColdRestore: true,
		});

		expect(mockClient.createOrAttachCalls).toHaveLength(1);
		expect(mockClient.cancelCreateOrAttachCalls).toEqual([]);

		const helperRequestId = mockClient.createOrAttachCalls[0]?.requestId;
		expect(typeof helperRequestId).toBe("string");
		mockClient.resolveCreateOrAttach(helperRequestId ?? "", 456);

		await expect(helperPromise).resolves.toMatchObject({
			isNew: true,
			wasRecovered: false,
		});
		await expect(mountedPromise).resolves.toMatchObject({
			isNew: true,
			wasRecovered: false,
		});
	});

	it("does not dispatch stale daemon work after canceling before dispatch", async () => {
		const manager = new DaemonTerminalManager();
		const paneId = "pane-attach-blocked";
		const managerInternals = manager as unknown as {
			daemonSessionIdsHydrated: boolean;
			daemonAliveSessionIds: Set<string>;
		};
		managerInternals.daemonSessionIdsHydrated = true;
		managerInternals.daemonAliveSessionIds = new Set([paneId]);
		mockClient.blockCreateOrAttach();

		const attachPromise = manager.createOrAttach({
			paneId,
			requestId: "req-blocked",
			tabId: "tab-1",
			workspaceId: "ws-1",
			skipColdRestore: true,
		});
		await new Promise((resolve) => setTimeout(resolve, 0));

		manager.cancelCreateOrAttach({ paneId, requestId: "req-blocked" });
		await expect(attachPromise).rejects.toThrow(
			TERMINAL_ATTACH_CANCELED_MESSAGE,
		);

		mockClient.releaseCreateOrAttach();
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(mockClient.createOrAttachCalls).toEqual([]);
	});

	it("aborts pending attaches during reset", async () => {
		const manager = new DaemonTerminalManager();
		const paneId = "pane-reset-attach";
		const managerInternals = manager as unknown as {
			daemonSessionIdsHydrated: boolean;
			daemonAliveSessionIds: Set<string>;
			sessions: Map<string, SessionInfo>;
		};
		managerInternals.daemonSessionIdsHydrated = true;
		managerInternals.daemonAliveSessionIds = new Set([paneId]);
		mockClient.blockCreateOrAttach();

		const attachPromise = manager.createOrAttach({
			paneId,
			requestId: "req-reset",
			tabId: "tab-1",
			workspaceId: "ws-1",
			skipColdRestore: true,
		});
		await new Promise((resolve) => setTimeout(resolve, 0));

		manager.reset();
		await expect(attachPromise).rejects.toThrow(
			TERMINAL_ATTACH_CANCELED_MESSAGE,
		);

		mockClient.releaseCreateOrAttach();
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(managerInternals.sessions.size).toBe(0);
		expect(managerInternals.daemonAliveSessionIds.has(paneId)).toBe(false);
	});

	/**
	 * Reproduction for #2748: TERMINAL_ATTACH_CANCELED when opening worktrees.
	 *
	 * WorkspaceInitEffects creates a tab and then calls createOrAttach for the
	 * same paneId that the Terminal lifecycle hook also attaches to. When BOTH
	 * calls omit joinPending, the second supersedes the first, aborting it with
	 * TERMINAL_ATTACH_CANCELED. The fix is for the caller (WorkspaceInitEffects)
	 * to pass joinPending: true so the two calls share one pending promise.
	 */
	it("cancels first attach when two non-joinPending calls race for the same pane (#2748)", async () => {
		const manager = new DaemonTerminalManager();
		const paneId = "pane-worktree-race";
		const managerInternals = manager as unknown as {
			daemonSessionIdsHydrated: boolean;
			daemonAliveSessionIds: Set<string>;
		};
		managerInternals.daemonSessionIdsHydrated = true;
		managerInternals.daemonAliveSessionIds = new Set([paneId]);

		// Lifecycle hook fires first (has requestId, no joinPending)
		const lifecyclePromise = manager.createOrAttach({
			paneId,
			requestId: "req-lifecycle",
			tabId: "tab-1",
			workspaceId: "ws-1",
			skipColdRestore: true,
		});
		await new Promise((resolve) => setTimeout(resolve, 0));

		// WorkspaceInitEffects fires second (no requestId, no joinPending)
		const initEffectsPromise = manager.createOrAttach({
			paneId,
			tabId: "tab-1",
			workspaceId: "ws-1",
			skipColdRestore: true,
		});

		// The lifecycle call is aborted - this is the bug the user sees
		await expect(lifecyclePromise).rejects.toThrow(
			TERMINAL_ATTACH_CANCELED_MESSAGE,
		);

		// The second call proceeds but if WorkspaceInitEffects had used
		// joinPending: true, both calls would have shared one promise
		const secondRequestId = mockClient.createOrAttachCalls.at(-1)?.requestId;
		expect(typeof secondRequestId).toBe("string");
		mockClient.resolveCreateOrAttach(secondRequestId ?? "");
		await expect(initEffectsPromise).resolves.toBeDefined();
	});

	it("joinPending avoids cancellation when WorkspaceInitEffects and lifecycle race (#2748 fix)", async () => {
		const manager = new DaemonTerminalManager();
		const paneId = "pane-worktree-fix";
		const managerInternals = manager as unknown as {
			daemonSessionIdsHydrated: boolean;
			daemonAliveSessionIds: Set<string>;
		};
		managerInternals.daemonSessionIdsHydrated = true;
		managerInternals.daemonAliveSessionIds = new Set([paneId]);

		// Lifecycle hook fires first (has requestId, no joinPending)
		const lifecyclePromise = manager.createOrAttach({
			paneId,
			requestId: "req-lifecycle-fix",
			tabId: "tab-1",
			workspaceId: "ws-1",
			skipColdRestore: true,
		});
		await new Promise((resolve) => setTimeout(resolve, 0));

		// WorkspaceInitEffects fires second WITH joinPending: true (the fix)
		const initEffectsPromise = manager.createOrAttach({
			paneId,
			tabId: "tab-1",
			workspaceId: "ws-1",
			skipColdRestore: true,
			joinPending: true,
		});

		// No cancellation! Both share the same promise
		expect(mockClient.cancelCreateOrAttachCalls).toEqual([]);
		expect(mockClient.createOrAttachCalls).toHaveLength(1);

		const requestId = mockClient.createOrAttachCalls[0]?.requestId;
		expect(typeof requestId).toBe("string");
		mockClient.resolveCreateOrAttach(requestId ?? "");

		await expect(lifecyclePromise).resolves.toMatchObject({ isNew: true });
		await expect(initEffectsPromise).resolves.toMatchObject({ isNew: true });
	});

	it("a view that mounts while a session resumes joins the resume instead of replacing it with a bare shell", async () => {
		const manager = new DaemonTerminalManager();
		const paneId = "pane-resume-race";
		const managerInternals = manager as unknown as {
			daemonSessionIdsHydrated: boolean;
			daemonAliveSessionIds: Set<string>;
		};
		managerInternals.daemonSessionIdsHydrated = true;
		managerInternals.daemonAliveSessionIds = new Set([paneId]);

		const resume = manager.createOrAttach({
			paneId,
			tabId: "tab-1",
			workspaceId: "ws-1",
			command: "claude --resume abc",
			skipColdRestore: true,
		});
		await new Promise((resolve) => setTimeout(resolve, 0));
		const view = manager.createOrAttach({
			paneId,
			requestId: "req-view",
			tabId: "tab-1",
			workspaceId: "ws-1",
			skipColdRestore: true,
		});
		// Both handled before the check, so a lost resume fails here and only here.
		const settled = Promise.allSettled([resume, view]);
		await new Promise((resolve) => setTimeout(resolve, 0));

		for (const { requestId } of mockClient.createOrAttachCalls)
			mockClient.resolveCreateOrAttach(requestId ?? "");
		expect((await settled).map((r) => r.status)).toEqual([
			"fulfilled",
			"fulfilled",
		]);
		expect(mockClient.createOrAttachCalls).toHaveLength(1);
	});

	it("propagates probe failures from forceKillAll instead of silently no-oping", async () => {
		const manager = new DaemonTerminalManager();
		mockClient.listSessionsIfRunningError = new Error("probe failed");

		await expect(manager.forceKillAll()).rejects.toThrow("probe failed");
		expect(mockClient.killAllCalls).toBe(0);
	});
});

describe("DaemonTerminalManager parked daemon", () => {
	const PARKED = "/Users/u/.odin/stale/Odin-1791635534.app";
	beforeEach(() => {
		mockClient = new MockTerminalHostClient();
	});

	it("restarts an idle daemon that runs from a parked bundle", async () => {
		const manager = new DaemonTerminalManager();
		manager.parkedBundle = async () => PARKED;
		mockClient.listSessionsIfRunningResult = {
			sessions: [{ sessionId: "old", isAlive: false }],
		};
		const shutdownOn = mockClient;
		expect(await manager.retireParkedDaemonIfIdle()).toBe(true);
		expect(shutdownOn.shutdownCalls).toEqual([{ killSessions: true }]);
	});

	it("keeps a parked daemon that still runs a session", async () => {
		const manager = new DaemonTerminalManager();
		manager.parkedBundle = async () => PARKED;
		mockClient.listSessionsIfRunningResult = {
			sessions: [{ sessionId: "live", isAlive: true }],
		};
		expect(await manager.retireParkedDaemonIfIdle()).toBe(false);
		expect(mockClient.shutdownCalls).toEqual([]);
	});

	it("keeps an idle daemon on the installed Odin", async () => {
		const manager = new DaemonTerminalManager();
		manager.parkedBundle = async () => null;
		expect(await manager.retireParkedDaemonIfIdle()).toBe(false);
		expect(mockClient.shutdownCalls).toEqual([]);
	});

	it("checks again when the last session exits", async () => {
		const manager = new DaemonTerminalManager();
		let asked = 0;
		manager.parkedBundle = async () => {
			asked++;
			return null;
		};
		mockClient.listSessionsIfRunningResult = {
			sessions: [{ sessionId: "pane-1", isAlive: true }],
		};
		await (
			manager as unknown as { ensureDaemonSessionIdsHydrated(): Promise<void> }
		).ensureDaemonSessionIdsHydrated();
		expect(asked).toBe(0);
		mockClient.emit("exit", "pane-1", 0);
		expect(asked).toBe(1);
	});
});

describe("DaemonTerminalManager holdKey", () => {
	beforeEach(() => {
		mockClient = new MockTerminalHostClient();
	});

	it("hands the hold to the worker when the daemon has no holdKey", async () => {
		const manager = new DaemonTerminalManager();
		const paneId = "pane-hold-1";
		(manager as unknown as { sessions: Map<string, SessionInfo> }).sessions.set(
			paneId,
			{
				paneId,
				workspaceId: "ws-1",
				isAlive: true,
				lastActive: Date.now(),
				cwd: "",
				pid: 123,
				cols: 80,
				rows: 24,
			},
		);
		const messages: unknown[] = [];
		const create = holdKeyWorker.create;
		holdKeyWorker.create = () => ({
			postMessage: (message: unknown) => {
				messages.push(message);
			},
		});
		try {
			await manager.holdKey({ paneId, data: " ", everyMs: 30 });
			await manager.releaseKey({ paneId });
		} finally {
			holdKeyWorker.create = create;
		}
		expect(messages).toEqual([
			{ type: "hold", sessionId: paneId, data: " ", everyMs: 30 },
			{ type: "release", sessionId: paneId },
		]);
	});

	it("writes to a daemon session no view attached since a restart", () => {
		const manager = new DaemonTerminalManager();
		(
			manager as unknown as { daemonAliveSessionIds: Set<string> }
		).daemonAliveSessionIds = new Set(["pane-live"]);
		manager.write({ paneId: "pane-live", data: "hi" });
		expect(mockClient.writes).toEqual([{ sessionId: "pane-live", data: "hi" }]);
		expect(() => manager.write({ paneId: "pane-gone", data: "hi" })).toThrow(
			"not found or not alive",
		);
	});

	it("refuses a hold on a session that is not alive", async () => {
		const manager = new DaemonTerminalManager();
		await expect(
			manager.holdKey({ paneId: "pane-gone", data: " ", everyMs: 30 }),
		).rejects.toThrow("not found or not alive");
	});
});
