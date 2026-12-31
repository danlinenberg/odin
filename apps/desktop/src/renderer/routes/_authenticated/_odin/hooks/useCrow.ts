import { toast } from "@odin/ui/sonner";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import {
	parseDataUrl,
	quote,
	useLaunchTaskSession,
} from "renderer/hooks/useLaunchTaskSession";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { emojify } from "renderer/lib/emoji";
import * as terminalCache from "renderer/screens/main/components/WorkspaceView/ContentView/TabsContent/Terminal/v1-terminal-cache";
import {
	claudeWithFlags,
	crowModelFlag,
	pickClaudeCommand,
	useClaudeCommand,
} from "renderer/stores/claude-command";
import { type CrowChat, useCrowChats } from "renderer/stores/crow-chats";
import { useDismissedActions } from "renderer/stores/dismissed-actions";
import { useDoneStore } from "renderer/stores/done";
import { sendToSession } from "renderer/stores/group-updates";
import { showHostScreen } from "renderer/stores/host-view";
import {
	inOffHours,
	useNextInLinePrompt,
} from "renderer/stores/next-in-line-prompt";
import { useOneByOne } from "renderer/stores/one-by-one";
import { useTabsStore } from "renderer/stores/tabs/store";
import type { Pane, PaneStatus } from "renderer/stores/tabs/types";
import {
	lastAgentHookAt,
	runInSessionShell,
} from "renderer/stores/tabs/useAgentHookListener";
import { crowRule, NOTIFICATION_EVENTS } from "shared/constants";
import type { OdinActionRequest } from "shared/notification-types";
import { odinGuide } from "shared/odin-guide";
import { profileOf } from "shared/odin-profile";
import {
	agentOnScreen,
	odinScreenStatus,
	spacesForCursorForward,
} from "shared/odin-screen-status";
import { CROW_TAG } from "shared/odin-tags";
import {
	ledByLine,
	memberNoteTarget,
	withGroup,
	withLeadGroup,
} from "shared/session-group";
import stripAnsi from "strip-ansi";
import { create } from "zustand";
import { type AllItem, rowFinishedWith, rowOfPane } from "../all/all-items";
import {
	existingProject,
	MAX_CUSTOM_OPTIONS,
	parseDueDay,
	parseQueuePlace,
	projectNamed,
	useTaskMeta,
} from "../all/task-meta";
import { useAllItems, useSearchableItems } from "../all/use-all-items";
import { useCardFlags } from "../board/card-flags";
import { useNextInLineQueue } from "../board/NextInLine";
import { phoneMove, phoneReply, phoneStart } from "../board/phone-resume";
import { remindSession } from "../board/SessionReminders";
import { type PromptImage, sessionTitle } from "../components/OdinPromptDialog";
import { useReminders } from "../components/Reminders";
import { unreadPing, useReplyWatch } from "../components/ReplyWatch";
import { askSecret } from "../components/SecretPrompt";
import { phoneNights } from "../night-agent/night-log";
import { sessionProject } from "../projects/project-sections";
import { sessionHistory } from "./crow-history";
import { listProjects, openItems, projectAction } from "./crow-projects";
import { addSchedule, editSchedule, listSchedules } from "./crow-schedule";
import { confirmInWindow, readSettings, writeSetting } from "./crow-settings";
import { readState, runAction, writeState } from "./crow-state";
import { SPOKEN_NOTE } from "./crow-voice";
import { startedOnHost } from "./host-started";
import { launchUnstarted } from "./launch-unstarted";
import { onScreen, onScreenNote } from "./on-screen";
import { phoneSourceRow, phoneSourceTasks } from "./phone-tasks";
import { useAwayMessages } from "./session-messages";
import { endSession, useDone } from "./useDone";
import { useOdinFeeds } from "./useOdinFeeds";
import { useOdinProfile } from "./useOdinProfile";
import {
	type OdinTask,
	parseTask,
	taskPrompt,
	useMyTasks,
	useOdinTasks,
} from "./useOdinTasks";
import { useOdinWorkspace } from "./useOdinWorkspace";
import { usePaneMeta } from "./usePaneMeta";
import { blockedMove } from "./usePendingFocus";
import { resumeSession } from "./useResumeSession";

/**
 * Marks the spare. A tag rather than a pane field of its own: `odinTags`
 * already survives the persist schema in main, a new field would be stripped
 * until main restarts. It isn't in TAG_VOCABULARY, so no card ever shows it.
 */
const WARM_TAG = "crow-spare";

/** The Quick question spare this replaced - started without the crow's rules. */
const LEGACY_WARM_TAG = "warm";

/** Re-exported for the board, which opens the crow's drawer by it. */
export { CROW_TAG };

/** The crow's open conversation - ✓ Done removes the pane, which ends it. */
export const crowPane = (panes: Record<string, Pane>): Pane | undefined =>
	Object.values(panes).find((pane) => pane.odinTags?.includes(CROW_TAG));

/**
 * Claude, told it is the crow and how to drive Odin. On Opus - the alias
 * always the latest one - unless the panel's picker says
 * otherwise; the board's sessions pick their own. Without Claude's own task
 * list, so "add a task" reaches Odin's backlog, and without its auto-memory,
 * so "always do X" becomes an Odin rule, not a memory file.
 */
export const crowCli = (args = "") => {
	const { commands, active, crowModel } = useClaudeCommand.getState();
	return claudeWithFlags(
		pickClaudeCommand(commands, active),
		`--dangerously-skip-permissions${crowModelFlag(crowModel)} --disallowedTools TaskCreate,TaskGet,TaskList,TaskUpdate,TodoWrite --settings ${quote(JSON.stringify({ autoMemoryEnabled: false }))} --append-system-prompt ${quote(crowRule)} ${args}`.trimEnd(),
	);
};

/** Long enough for a fresh spare to reach the daemon's session list. */
const SPAWN_GRACE_MS = 30_000;

/** How long a question waits for Claude's prompt when the spare is still booting. */
const READY_TIMEOUT_MS = 90_000;

/**
 * A turn silent this long is stuck (a hung tool, a request that never came
 * back): Claude never takes a message typed behind it, so a follow-up resumes
 * the conversation in a fresh process instead.
 */
const STUCK_MS = 10 * 60_000;

/**
 * How long Huginn's "working" has to go without a hook before his screen is
 * read to check it - the board's repair scan waits the same.
 */
const QUIET_MS = 120_000;

/**
 * What Huginn's screen says about a "working" the hooks went quiet on: the
 * status to write, or undefined to leave it. A turn cut with Esc or Ctrl+C
 * fires no Stop hook, and a restart can leave his PTY at a bare shell, so
 * without this the raven nodded "working" for a day. The board's scan repairs
 * its cards this way, but skips him: he has no task title.
 */
export function crowScreenRepair(screen: string): PaneStatus | undefined {
	if (!agentOnScreen(screen)) return "idle";
	const read = odinScreenStatus(screen);
	return read === "working" ? undefined : read;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The spare: a Claude session with no title yet, so it isn't a board card. */
const warmPane = (panes: Record<string, Pane>): Pane | undefined =>
	Object.values(panes).find(
		(pane) => pane.odinTags?.includes(WARM_TAG) && !pane.odinTaskTitle,
	);

/** Who opens the crow's dialog - the hotkey, or the crow button. */
export const useCrowDialog = create<{
	isOpen: boolean;
	setOpen: (isOpen: boolean) => void;
}>((set) => ({ isOpen: false, setOpen: (isOpen) => set({ isOpen }) }));

/**
 * The crow: Odin's own agent. A Claude that's already up and sitting at its
 * prompt, so asking costs no boot, and it answers in its own panel, and that can drive Odin through `/odin`
 * (crowRule) - list the backlog, start tasks, add one. Asking One spare runs hidden (no title, so it's no card);
 * types the ask in and opens its drawer - still no card - and a
 * fresh spare starts behind it. The conversation persists: the next question
 * follows up in it, until ✓ Done in its drawer ends it.
 *
 * Mount once - the layout does: it also answers the crow's `/odin` calls.
 * Returns `ask`, `listenIn` for a spoken question, and `resume` for an earlier chat.
 */
export function useCrow() {
	const utils = electronTrpc.useUtils();
	const { ensureWorkspace, hasFolder } = useOdinWorkspace();
	const { data: daemon } = electronTrpc.terminal.listDaemonSessions.useQuery(
		undefined,
		{ refetchInterval: 15_000 },
	);
	const warmId = useTabsStore((s) => warmPane(s.panes)?.id);
	const spawning = useRef<Promise<string | null> | null>(null);
	const spawnedAt = useRef(0);

	/** Start a spare: the board's own launch, minus the prompt and the card. */
	const startSpare = async (): Promise<string | null> => {
		spawnedAt.current = Date.now();
		const ensured = await ensureWorkspace();
		if (!ensured.ok) return null;
		const { id: workspaceId } = ensured.workspace;
		const cwd = (await utils.client.workspaces.get.query({ id: workspaceId }))
			?.worktreePath;
		if (!cwd) return null;
		const { tabId, paneId } = useTabsStore
			.getState()
			.addTab(workspaceId, { initialCwd: cwd });
		const sessionId = crypto.randomUUID();
		useTabsStore.setState((state) => ({
			panes: {
				...state.panes,
				[paneId]: {
					...state.panes[paneId],
					claudeSessionId: sessionId,
					odinTags: [WARM_TAG],
				},
			},
		}));
		await utils.client.terminal.createOrAttach.mutate({
			paneId,
			tabId,
			workspaceId,
			cwd,
			command: `cd ${quote(cwd)} && ${crowCli(`--session-id ${sessionId}`)}`,
		});
		return paneId;
	};
	const spawn = () => {
		spawning.current ??= startSpare()
			.catch((error) => {
				console.warn("[main] crow: spare failed to start", error);
				return null;
			})
			.finally(() => {
				spawning.current = null;
			});
		return spawning.current;
	};

	/** The live spare, starting one if it's missing or its PTY died. */
	const ensureWarm = async (
		sessions: { sessionId: string; isAlive: boolean }[],
	): Promise<string | null> => {
		if (spawning.current) return spawning.current;
		const pane = warmPane(useTabsStore.getState().panes);
		if (pane) {
			const alive = sessions.some((s) => s.sessionId === pane.id && s.isAlive);
			if (alive || Date.now() - spawnedAt.current < SPAWN_GRACE_MS)
				return pane.id;
			// Persisted from a run whose daemon is gone - nothing in it to ask.
			useTabsStore.getState().removePane(pane.id);
		}
		return spawn();
	};

	// Quick question's spare has no crow rules - end it, the crow starts its own.
	useEffect(() => {
		const { panes, removePane } = useTabsStore.getState();
		for (const pane of Object.values(panes))
			if (pane.odinTags?.includes(LEGACY_WARM_TAG) && !pane.odinTaskTitle)
				removePane(pane.id);
	}, []);

	// Keep one spare: on start, after each ask takes it, and if it dies. Not
	// before there is a folder to start in: only the user's own ask may open the
	// folder question, never a launch.
	// biome-ignore lint/correctness/useExhaustiveDependencies: ensureWarm reads the store, the three deps are the triggers
	useEffect(() => {
		if (daemon && hasFolder) void ensureWarm(daemon.sessions);
	}, [daemon, warmId, hasFolder]);

	/** Where a pane's Claude runs - `initialCwd` is cleared once its drawer opens. */
	const placeOf = async (pane: Pane | undefined) => {
		const workspaceId = useTabsStore
			.getState()
			.tabs.find((t) => t.id === pane?.tabId)?.workspaceId;
		const cwd =
			workspaceId &&
			(pane?.initialCwd ??
				(await utils.client.workspaces.get.query({ id: workspaceId }))
					?.worktreePath);
		return workspaceId && cwd ? { workspaceId, cwd } : undefined;
	};

	/** Claude back in the pane's PTY, on the conversation it wrote down. */
	const resumeIn = async (
		pane: Pane,
		workspaceId: string,
		cwd: string,
		sessionId: string,
	) => {
		await utils.client.terminal.kill
			.mutate({ paneId: pane.id, source: "crow:resumeIn" })
			.catch(() => {});
		await utils.client.terminal.createOrAttach.mutate({
			paneId: pane.id,
			tabId: pane.tabId,
			workspaceId,
			cwd,
			command: `cd ${quote(cwd)} && ${crowCli(`--resume ${sessionId}`)}`,
			allowKilled: true,
		});
	};

	/**
	 * The open conversation, live. A PTY that died with the daemon comes back
	 * with `claude --resume`. False for one Claude never wrote down - the
	 * question goes to the spare.
	 */
	const reopen = async (
		pane: Pane,
		sessions: { sessionId: string; isAlive: boolean }[],
		workspaceId: string,
		cwd: string,
	): Promise<boolean> => {
		const alive = sessions.some((s) => s.sessionId === pane.id && s.isAlive);
		// His screen, not his status: a "working" a hook never cleared had the
		// follow-up kill a Claude sitting at his prompt and start him over, and
		// a PTY left at a bare shell took the question as a shell command.
		// Unreadable counts as Claude there, as before.
		const text = alive
			? await utils.client.terminal.readScreen
					.query({ paneId: pane.id })
					.then((read) => read.text)
					.catch(() => null)
			: null;
		const screen = text && stripAnsi(spacesForCursorForward(text));
		const live = alive && (!screen || agentOnScreen(screen));
		if (live && screen && odinScreenStatus(screen) !== "working") return true;
		if (live && pane.status !== "working") return true;
		const id = pane.claudeSessionId;
		const transcript = id
			? await utils.client.terminal.readClaudeTranscript
					.query({ sessionId: id })
					.catch((error) =>
						String(error).includes("No transcript on this machine")
							? null
							: undefined,
					)
			: null;
		if (live) {
			const at = transcript?.messages.at(-1)?.at;
			if (!at || Date.now() - Date.parse(at) < STUCK_MS) return true;
		}
		const onDisk = transcript !== null;
		if (!onDisk || !id) return false;
		await resumeIn(pane, workspaceId, cwd, id);
		return true;
	};

	// A new pick in the panel: the spare booted on the old model, so it goes
	// and the keep-one-spare effect starts one on the new. An open
	// conversation moves over with its history - a resume, as after a daemon
	// restart; one Claude hasn't written down yet stays put until New chat.
	const crowModel = useClaudeCommand((s) => s.crowModel);
	const lastModel = useRef(crowModel);
	// biome-ignore lint/correctness/useExhaustiveDependencies: the pick is the trigger; the rest reads the store at call time
	useEffect(() => {
		if (lastModel.current === crowModel) return;
		lastModel.current = crowModel;
		void (async () => {
			// A spare mid-start lands first, so its PTY isn't orphaned.
			await spawning.current;
			const store = useTabsStore.getState();
			const spare = warmPane(store.panes);
			if (spare) store.removePane(spare.id);
			const open = crowPane(store.panes);
			const id = open?.claudeSessionId;
			if (!open || !id) return;
			const place = await placeOf(open);
			const onDisk = await utils.client.terminal.readClaudeTranscript
				.query({ sessionId: id })
				.then(
					() => true,
					() => false,
				);
			if (!place || !onDisk) return;
			await resumeIn(open, place.workspaceId, place.cwd, id);
			// Out of Working: a turn cut mid-way fires no Stop hook.
			useTabsStore.getState().setPaneStatus(open.id, "idle");
		})().catch((error) =>
			console.warn("[main] crow: could not switch model", error),
		);
	}, [crowModel]);

	/** Wait for Claude's idle prompt - a spare that only just started may still be booting. */
	const waitForPrompt = async (pane: Pane, workspaceId: string) => {
		for (const end = Date.now() + READY_TIMEOUT_MS; Date.now() < end; ) {
			// The drawer may already be showing it: read at its size, so the read
			// isn't a resize (same rule as the board's screen scan).
			const mounted = terminalCache.get(pane.id)?.xterm;
			try {
				const result = (await utils.client.terminal.createOrAttach.mutate({
					paneId: pane.id,
					tabId: pane.tabId,
					workspaceId,
					skipColdRestore: true,
					joinPending: true,
					...(mounted && { cols: mounted.cols, rows: mounted.rows }),
				})) as { snapshot?: { snapshotAnsi?: string } };
				const screen = stripAnsi(
					spacesForCursorForward(result?.snapshot?.snapshotAnsi ?? ""),
				);
				// Still answering the last question counts: Claude queues a
				// follow-up typed mid-turn and takes it when the turn ends.
				const status = odinScreenStatus(screen);
				if (status === "review" || status === "working") return true;
			} catch {
				// An attach the drawer superseded - read again next tick.
			}
			await sleep(1_000);
		}
		return false;
	};

	/** The Claude the next question goes to: the open conversation, else the spare. */
	const target = async () => {
		const { sessions } = await utils.client.terminal.listDaemonSessions.query();
		const open = crowPane(useTabsStore.getState().panes);
		const openAt = await placeOf(open);
		const followUp =
			!!open &&
			!!openAt &&
			(await reopen(open, sessions, openAt.workspaceId, openAt.cwd));
		// One that can't be followed up is over - the spare starts a new one.
		if (open && !followUp) useTabsStore.getState().removePane(open.id);
		const paneId = followUp ? open.id : await ensureWarm(sessions);
		const pane = paneId ? useTabsStore.getState().panes[paneId] : undefined;
		const place = followUp ? openAt : await placeOf(pane);
		if (pane && place) return { pane, place, followUp };
		toast.error("Couldn't start a session for the raven");
		return null;
	};

	/** The pane whose Claude takes down what you say, at its prompt. Null when there is none. */
	const listenIn = async (): Promise<string | null> => {
		const to = await target();
		if (!to) return null;
		if (await waitForPrompt(to.pane, to.place.workspaceId)) return to.pane.id;
		toast.error("The raven isn't ready to listen yet. Try again in a moment.");
		return null;
	};

	const ask = async (
		raw: string,
		files: PromptImage[],
		spoken = false,
	): Promise<boolean> => {
		const question = raw.trim();
		if (!question && files.length === 0) return false;
		// Read now: starting him takes seconds, and you may move on meanwhile.
		const note = [onScreenNote(onScreen()), spoken && SPOKEN_NOTE]
			.filter(Boolean)
			.join("\n\n");
		const to = await target();
		if (!to) return false;
		const { pane, place, followUp } = to;
		const store = useTabsStore.getState();
		const { workspaceId } = place;

		// Attachments become files Claude reads by path, as in a launch.
		const paths: string[] = [];
		const attachments = `${place.cwd}/.odin/attachments`;
		if (files.some((file) => file.dataUrl))
			await utils.client.filesystem.createDirectory.mutate({
				workspaceId,
				absolutePath: attachments,
				recursive: true,
			});
		for (const [index, file] of files.entries()) {
			if (!file.dataUrl) {
				if (file.path) paths.push(file.path);
				continue;
			}
			const { base64, extension } = parseDataUrl(file.dataUrl);
			const filePath = `${attachments}/crow-${Date.now()}-${index}.${extension}`;
			await utils.client.filesystem.writeFile.mutate({
				workspaceId,
				absolutePath: filePath,
				content: { kind: "base64", data: base64 },
			});
			paths.push(filePath);
		}
		const text = [question, ...paths].filter(Boolean).join("\n");

		// Claim the spare - no odinTaskTitle, so it stays off the board. A
		// follow-up keeps the conversation's first question as its title.
		if (!followUp) {
			const title = sessionTitle(question, "Raven");
			if (pane.claudeSessionId)
				useCrowChats.getState().save({
					sessionId: pane.claudeSessionId,
					title,
					cwd: place.cwd,
					at: Date.now(),
				});
			store.setTabAutoTitle(pane.tabId, title);
			store.setPaneAutoTitle(pane.id, title);
			useTabsStore.setState((state) => ({
				panes: {
					...state.panes,
					[pane.id]: {
						...state.panes[pane.id],
						odinBrief: text,
						odinTags: [CROW_TAG],
					},
				},
			}));
		}
		// No navigation: the crow's panel shows the conversation where you asked.
		store.setPaneStatus(pane.id, "working");

		// Typed, not passed as an argument - the process is already running. As a
		// bracketed paste (Claude turns the mode on), so a multi-line question
		// lands whole instead of each newline submitting; Enter goes separately.
		void (async () => {
			if (!(await waitForPrompt(pane, workspaceId))) {
				useTabsStore.getState().setPaneStatus(pane.id, "permission");
				toast.error("The session didn't reach its prompt - type it in");
				return;
			}
			await utils.client.terminal.setCrowNote
				.mutate({ paneId: pane.id, note })
				.catch((error) =>
					console.warn("[main] crow: could not say what is on screen", error),
				);
			await utils.client.terminal.write.mutate({
				paneId: pane.id,
				data: `\x1b[200~${text}\x1b[201~`,
			});
			await sleep(50);
			await utils.client.terminal.write.mutate({ paneId: pane.id, data: "\r" });
		})();
		return true;
	};

	/** An earlier chat, back as the open conversation - Claude resumes it. */
	const resume = async (chat: CrowChat): Promise<boolean> => {
		const ensured = await ensureWorkspace();
		if (!ensured.ok) return false;
		const onDisk = await utils.client.terminal.readClaudeTranscript
			.query({ sessionId: chat.sessionId })
			.then(
				() => true,
				(error) => !String(error).includes("No transcript on this machine"),
			);
		if (!onDisk) {
			useCrowChats.getState().drop(chat.sessionId);
			toast.error("That chat is no longer on this computer");
			return false;
		}
		const open = crowPane(useTabsStore.getState().panes);
		if (open) endSession(open.id);
		const workspaceId = ensured.workspace.id;
		const store = useTabsStore.getState();
		const { tabId, paneId } = store.addTab(workspaceId, {
			initialCwd: chat.cwd,
		});
		store.setTabAutoTitle(tabId, chat.title);
		store.setPaneAutoTitle(paneId, chat.title);
		useTabsStore.setState((state) => ({
			panes: {
				...state.panes,
				[paneId]: {
					...state.panes[paneId],
					claudeSessionId: chat.sessionId,
					odinTags: [CROW_TAG],
				},
			},
		}));
		await utils.client.terminal.createOrAttach.mutate({
			paneId,
			tabId,
			workspaceId,
			cwd: chat.cwd,
			command: `cd ${quote(chat.cwd)} && ${crowCli(`--resume ${chat.sessionId}`)}`,
		});
		useCrowChats.getState().save({ ...chat, at: Date.now() });
		// The panel shows a conversation once the daemon lists it alive.
		await utils.terminal.listDaemonSessions.invalidate();
		return true;
	};

	useAwayMessages();

	// The crow's `/odin` calls. Read off a ref at call time, so the
	// subscription isn't torn down on every store change.
	const { todos, add, setPane } = useMyTasks();
	const { isDone, set: setRowDone } = useDone();
	const rows = useSearchableItems();
	// What the phone's Tasks lists beside my own: Tasks > All's rows (every
	// source, not Done, duplicates merged), less those with a live session,
	// which the phone's Board shows.
	const queue = useNextInLineQueue();
	const waiting = useAllItems().filter((row) => !queue.livePaneFor(row));
	const { syncStale } = useOdinFeeds();
	const { launch } = useLaunchTaskSession();
	const odinReply = electronTrpc.notifications.odinReply.useMutation();
	const router = useRouter();
	const { switchTo: switchProfile, activeId } = useOdinProfile();
	const deps = {
		switchProfile,
		activeId,
		todos,
		add,
		setPane,
		isDone,
		setRowDone,
		rows,
		waiting,
		startRow: queue.start,
		syncStale,
		launch,
		ensureWorkspace,
		router,
		utils,
	};
	const latest = useRef(deps);
	latest.current = deps;
	electronTrpc.notifications.subscribe.useSubscription(undefined, {
		onData: (event) => {
			if (event.type !== NOTIFICATION_EVENTS.ODIN_ACTION || !event.data) return;
			const request = event.data as OdinActionRequest;
			// A throw still answers: main otherwise waits out its whole timeout.
			void Promise.resolve()
				.then(() => runOdinAction(request, latest.current))
				.catch((error) => `Odin failed: ${error?.message ?? error}`)
				.then((text) => odinReply.mutate({ id: request.id, text }));
		},
	});

	// Huginn stuck on "working" with no hook for a while: read his screen, and
	// write what two reads in a row agree on - one caught mid-repaint can lie.
	useEffect(() => {
		let lastRead: PaneStatus | undefined;
		const check = async () => {
			const pane = crowPane(useTabsStore.getState().panes);
			const since = Math.max(
				pane?.odinStatusAt ?? 0,
				(pane && lastAgentHookAt.get(pane.id)) || 0,
			);
			if (!pane || pane.status !== "working" || Date.now() - since < QUIET_MS) {
				lastRead = undefined;
				return;
			}
			const { text } = await utils.client.terminal.readScreen.query({
				paneId: pane.id,
			});
			// No screen: his PTY is gone, so nothing is working.
			const read = crowScreenRepair(
				stripAnsi(spacesForCursorForward(text ?? "")),
			);
			if (read && read === lastRead) {
				useTabsStore.getState().setPaneStatus(pane.id, read);
				lastRead = undefined;
			} else lastRead = read;
		};
		const timer = setInterval(() => void check().catch(() => {}), 15_000);
		return () => clearInterval(timer);
	}, [utils]);

	// One by one: start the next task once the last one stops working.
	useEffect(() => {
		let running = false;
		const tick = async () => {
			const { ids, paneId } = useOneByOne.getState();
			if (running || ids.length === 0) return;
			const last = paneId && useTabsStore.getState().panes[paneId];
			if (
				last &&
				!last.completed &&
				(last.status === "working" || !!last.odinQueued)
			)
				return;
			running = true;
			try {
				const [id, ...rest] = ids;
				const task = backlogOf(latest.current).find((t) => t.id === id);
				// Done or deleted since it was lined up: skip it.
				const started = task && (await launchTask(task, latest.current));
				useOneByOne.setState({ ids: rest, paneId: started || undefined });
			} finally {
				running = false;
			}
		};
		const timer = setInterval(() => void tick(), 15_000);
		return () => clearInterval(timer);
	}, []);

	// Back on a profile: the sessions its own sessions asked for while Odin
	// was on another one start now, with this profile's accounts and host.
	useEffect(() => {
		const mine = heldStarts.filter((held) => held.profileId === activeId);
		for (const held of mine) {
			heldStarts.splice(heldStarts.indexOf(held), 1);
			const task = backlogOf(latest.current).find(
				(todo) => todo.id === held.taskId,
			);
			// Done or deleted meanwhile: nothing to start.
			if (task)
				void launchTask(
					task,
					latest.current,
					undefined,
					undefined,
					undefined,
					held.from,
				);
		}
	}, [activeId]);

	return { ask, listenIn, resume };
}

/** Start one backlog task on the board; its paneId, or null when it failed. */
async function launchTask(
	task: CrowDeps["todos"][number],
	deps: CrowDeps,
	onCreated?: (paneId: string) => void,
	onHost?: boolean,
	/** Why it failed, for a caller that answers someone not looking at the toast. */
	onFailed?: (error: string) => void,
	/** The session that asked for it (`from=`): the new one joins its group. */
	from?: string,
	/** Context typed on the phone's Start, as the desktop's "+ Add context". */
	context?: string,
): Promise<string | null> {
	// Its Slack thread already has a session the host's Night Agent started:
	// a second one would do the same work over.
	const ran = await startedOnHost(taskPrompt(task));
	if (ran) {
		const why = `Not started: the remote host already ran a session on this task's Slack thread ("${ran.title}").`;
		toast.info(`${emojify(task.title)}: ${why}`);
		onFailed?.(why);
		return null;
	}
	const lead = from ? leadGroup(from) : undefined;
	const ensured = await deps.ensureWorkspace(null, { askForFolder: false });
	if (!ensured.ok) {
		toast.error(ensured.error);
		onFailed?.(ensured.error);
		return null;
	}
	const result = await deps.launch({
		key: task.id,
		workspaceId: ensured.workspace.id,
		title: task.title,
		description: task.notes || null,
		brief: taskPrompt(task),
		skill: task.skill,
		repoPath: task.repo,
		onHost,
		onHostName: task.onHostName,
		guidelines: [lead && ledByLine(lead.title, lead.group), context]
			.filter(Boolean)
			.join("\n\n"),
		onCreated: (created) => {
			if (lead)
				useTabsStore.setState((state) => ({
					panes: withGroup(state.panes, created.paneId, lead.group),
				}));
			// Linked once the card is up, not when the launch returns: a remote
			// launch can take minutes, and an unlinked task looks never started,
			// so the "already ran" guard let a rerun start it a second time.
			deps.setPane(task.id, created.paneId);
			onCreated?.(created.paneId);
		},
	});
	if (!result.ok) {
		// The card is gone again: the task goes back to how it was.
		useOdinTasks.setState((state) => ({
			tasks: state.tasks.map((t) =>
				t.id === task.id
					? { ...t, paneId: task.paneId, paneIds: task.paneIds }
					: t,
			),
		}));
		toast.error(`${emojify(task.title)}: ${result.error}`);
		onFailed?.(result.error);
		return null;
	}
	deps.setPane(task.id, result.paneId);
	return result.paneId;
}

/**
 * The open session `paneId` puts what it starts with: in its group (made now
 * when it has none, led by it), and that group's leader's title for the new
 * sessions' prompts. Undefined for a pane that isn't an open session.
 */
function leadGroup(
	paneId: string,
): { group: string; title: string } | undefined {
	const starter = useTabsStore.getState().panes[paneId];
	if (!starter || starter.completed) return undefined;
	useTabsStore.setState((state) => ({
		panes: withLeadGroup(state.panes, paneId),
	}));
	const panes = useTabsStore.getState().panes;
	const group = panes[paneId]?.odinGroup?.name;
	if (!group) return undefined;
	const leader = panes[memberNoteTarget(panes, paneId) ?? paneId];
	return {
		group,
		title: leader?.userTitle ?? leader?.odinTaskTitle ?? leader?.name ?? group,
	};
}

/**
 * Start a task and answer its paneId as JSON the moment its card is on the
 * board - not when the launch resolves, which can sit behind the capacity gate.
 */
function openedPane(
	task: CrowDeps["todos"][number],
	deps: CrowDeps,
	onHost?: boolean,
	context?: string,
): Promise<string> {
	return new Promise((resolve) => {
		let error = "Couldn't start it.";
		const answer = (paneId: string | null) =>
			resolve(JSON.stringify(paneId ? { paneId } : { error }));
		void launchTask(
			task,
			deps,
			answer,
			onHost,
			(why) => {
				error = why;
			},
			undefined,
			context,
		).then(answer);
	});
}

/** The backlog: My Tasks minus automations and what's put away as Done. */
const backlogOf = (deps: CrowDeps) =>
	deps.todos.filter((task) => !deps.isDone({ key: `task:${task.id}` }));

/**
 * The profile of the session that asked, when Odin's window is on another
 * one. What that session adds or starts belongs to its own profile: started
 * now, it would get the other profile's accounts, host and task list.
 */
export function awayProfile(
	from: string | undefined,
	activeId: string,
): string | undefined {
	const pane = from ? useTabsStore.getState().panes[from] : undefined;
	if (!pane) return undefined;
	const own = profileOf(pane.odinProfile);
	return own === activeId ? undefined : own;
}

/** How long an add counts as a retry of the same one, not a second task. */
const RETRY_WINDOW_MS = 30 * 60_000;

/**
 * The task a retried `add` already made: same title and notes, added in the
 * last half hour and not a schedule. A call that timed out on the session's
 * side (a slow tunnel, a busy window) often still lands, so the retry would
 * otherwise add, and start, the same task twice.
 */
export function retriedAdd(
	tasks: OdinTask[],
	text: string,
	now = Date.now(),
): OdinTask | undefined {
	const { title, notes } = parseTask(text);
	return tasks.find(
		(task) =>
			!task.cron &&
			task.title === title &&
			task.notes === notes &&
			now - task.createdAt < RETRY_WINDOW_MS,
	);
}

const TWIN_WINDOW_MS = 30 * 24 * 60 * 60_000;

/** A title's first three words, lowercased, punctuation dropped. */
function titleHead(title: string): string | undefined {
	const words = title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
	return words.length >= 3 ? words.slice(0, 3).join(" ") : undefined;
}

/**
 * A session already started, in the last 30 days, on work whose title opens
 * with the same three words, done or not: a second start would redo it.
 * The tasks and sessions lists hide finished ones, so a session that looks
 * there finds nothing and starts the same work again.
 */
export function startedTwin(
	tasks: OdinTask[],
	text: string,
	now = Date.now(),
): OdinTask | undefined {
	const head = titleHead(parseTask(text).title);
	if (!head) return undefined;
	return tasks.find(
		(task) =>
			!task.cron &&
			!!task.paneId &&
			now - task.createdAt < TWIN_WINDOW_MS &&
			titleHead(task.title) === head,
	);
}

/** Why a start was refused: the earlier session, and how to go on anyway. */
function twinNote(earlier: OdinTask, open: boolean): string {
	const when = new Date(earlier.createdAt).toISOString().slice(0, 10);
	const where = open
		? "its session is still on the board"
		: "its session has finished";
	return `a session already ran on "${earlier.title}" (added ${when}; ${where}). Check what it left (its PRs, files and replies) before redoing that work. If this really is other work, ask again with --data-urlencode again=true.`;
}

/** Sessions asked for from another profile: each starts once Odin is on its profile. */
const heldStarts: { taskId: string; profileId: string; from: string }[] = [];

type CrowDeps = {
	switchProfile: ReturnType<typeof useOdinProfile>["switchTo"];
	activeId: string;
	todos: ReturnType<typeof useMyTasks>["todos"];
	add: ReturnType<typeof useMyTasks>["add"];
	setPane: ReturnType<typeof useMyTasks>["setPane"];
	isDone: ReturnType<typeof useDone>["isDone"];
	setRowDone: ReturnType<typeof useDone>["set"];
	/** Every feed row, Done'd ones included - what a session was started on. */
	rows: (AllItem & { done: boolean })[];
	/** Next in line, in its order: my own tasks and the feeds' rows not started. */
	waiting: AllItem[];
	startRow: ReturnType<typeof useNextInLineQueue>["start"];
	syncStale: ReturnType<typeof useOdinFeeds>["syncStale"];
	launch: ReturnType<typeof useLaunchTaskSession>["launch"];
	ensureWorkspace: ReturnType<typeof useOdinWorkspace>["ensureWorkspace"];
	router: ReturnType<typeof useRouter>;
	/** Main's calls, and the window's caches of them, for action=setting. */
	utils: ReturnType<typeof electronTrpc.useUtils>;
};

/**
 * End a session the way the board's Done does: the feed row it was started on
 * is finished with it. The phone's Done and Remind me came here and only
 * removed the pane, so the task went back to waiting, as if never started.
 */
function endSessionAndRow(pane: Pane, deps: CrowDeps) {
	const row = rowOfPane(deps.rows, pane);
	// Another session still open on the same task keeps it open.
	const others = Object.values(useTabsStore.getState().panes);
	if (
		row &&
		!deps.isDone(row) &&
		rowFinishedWith(others, pane.id, row, deps.rows)
	)
		deps.setRowDone(row, true);
	endSession(pane.id);
}

/**
 * A child session's message to its group's parent, sent now instead of at the
 * end of its turn: typed into the parent like the end-of-turn note, and a
 * closed parent is resumed with it. A parent parked in Idle gets nothing.
 */
export function tellParent(
	args: Record<string, string | undefined>,
	panes: Record<string, Pane>,
	send = sendToSession,
): string {
	const from = args.from ?? "";
	const text = args.text?.trim();
	if (!panes[from]) return "Need from=$ODIN_PANE_ID: the session sending it.";
	if (!text) return "Need text: the message for the parent.";
	const parentId = memberNoteTarget(panes, from);
	const parent = parentId ? panes[parentId] : undefined;
	if (!parentId || !parent)
		return "This session has no parent: it is in no session group, its group has no parent, or it is the parent.";
	return sendMessage(from, parent, text, "the parent", send);
}

/** The most messages one session sends another in an hour: two that answer each other end there. */
const MAX_TELLS = 10;
const tellTimes = new Map<string, number[]>();

function sendMessage(
	from: string,
	to: Pane,
	text: string,
	who: string,
	send: typeof sendToSession,
): string {
	const title = to.userTitle ?? to.odinTaskTitle ?? to.name;
	if (to.odinParked)
		return `Not sent: ${who} "${title}" is parked in Idle by the user.`;
	const pair = `${from}>${to.id}`;
	const now = Date.now();
	const recent = (tellTimes.get(pair) ?? []).filter(
		(at) => now - at < 60 * 60_000,
	);
	if (recent.length >= MAX_TELLS)
		return `Not sent: this session sent ${who} "${title}" ${MAX_TELLS} messages in the last hour, the most Odin allows. Don't retry: tell the user where it stands.`;
	if (!send(from, to.id, text))
		return "Not sent: Odin's board isn't open to type it.";
	tellTimes.set(pair, [...recent, now]);
	return `Sent to ${who} "${title}". Odin types it in when its prompt is free, or resumes it with it if it is closed. One that is asking the user something for over a minute doesn't get it. An answer comes to you as a message: don't wait or poll for it.`;
}

/**
 * A session's message to another of the user's own sessions, named by its
 * pane id or by (part of) a title only it has. Both are in the profile on
 * screen: the board that types it knows no other.
 */
export function tellSession(
	args: Record<string, string | undefined>,
	panes: Record<string, Pane>,
	activeId: string,
	send = sendToSession,
): string {
	const from = args.from ?? "";
	const text = args.text?.trim();
	const to = args.to?.trim().toLowerCase();
	if (!panes[from]) return "Need from=$ODIN_PANE_ID: the session sending it.";
	if (!to) return "Need to: the paneId or title of the session it is for.";
	if (!text) return "Need text: the message.";
	const sessions = Object.values(panes).filter(
		(pane) =>
			pane.odinTaskTitle &&
			!pane.completed &&
			profileOf(pane.odinProfile) === activeId,
	);
	if (!sessions.some((pane) => pane.id === from))
		return "Not sent: this session is not on the board of the profile Odin shows now.";
	const others = sessions.filter((pane) => pane.id !== from);
	const titled = (test: (title: string) => boolean) =>
		others.filter((pane) =>
			[pane.odinTaskTitle, pane.userTitle].some(
				(title) => title && test(title.toLowerCase()),
			),
		);
	const found =
		[
			others.filter((pane) => pane.id.toLowerCase() === to),
			titled((title) => title === to),
			titled((title) => title.includes(to)),
		].find((matches) => matches.length) ?? [];
	const [target] = found;
	if (!target || found.length > 1)
		return `Not sent: ${found.length || "no"} other sessions match "${args.to}". Send it again with to=<paneId> of the right one:\n${(found.length ? found : others).map((pane) => `${pane.id} ${pane.userTitle ?? pane.odinTaskTitle}`).join("\n")}`;
	if (target.odinQueued)
		return `Not sent: "${target.odinTaskTitle}" is queued and has not started yet (${target.odinQueued.reason}).`;
	return sendMessage(from, target, text, "the session", send);
}

/** One `/odin` call, answered as the text the crow reads back. */
function runOdinAction(
	{ action, args }: OdinActionRequest,
	deps: CrowDeps,
): string | Promise<string> {
	const panes = useTabsStore.getState().panes;
	const started = (paneId?: string) =>
		!!paneId && !!panes[paneId] && !panes[paneId].completed;
	/** Why a started task hasn't run yet - the launch gate holds it. */
	const queued = (paneId?: string) =>
		paneId ? panes[paneId]?.odinQueued?.reason : undefined;
	// The phone's refresh button: every feed its Tasks lists, fetched now.
	// A slow source (a full Slack sync) is not waited out: its rows come
	// with the phone's next look.
	if (action === "phone-sync")
		return Promise.race([
			deps.syncStale(0),
			new Promise((resolve) => setTimeout(resolve, 15_000)),
		]).then(() => "ok");
	// The phone's Tasks: my own, then the feeds' rows. Its look refreshes a
	// feed older than the poll, which a hidden window pauses; not waited for,
	// the phone asks again in a few seconds.
	const forPhone = action === "phone-tasks";
	if (forPhone) void deps.syncStale();
	if (action === "tasks" || forPhone) {
		const { queue } = useTaskMeta.getState();
		const { reminders } = useReminders.getState();
		return JSON.stringify([
			...backlogOf(deps).map((task) => ({
				id: task.id,
				title: task.title,
				notes: task.notes || undefined,
				due: reminders[`task:${task.id}`]?.due,
				// Its place on Up next, 0 first; absent when it isn't lined up.
				upNext: queue.includes(`task:${task.id}`)
					? queue.indexOf(`task:${task.id}`)
					: undefined,
				priority: task.priority || 2,
				skill: task.skill,
				repo: task.repo,
				started: started(task.paneId),
				// A session was started on it at some point, open or not.
				ran: !!task.paneId,
				queued: queued(task.paneId),
				// Where the New task box set it to run, if it did.
				onHost: task.onHost,
			})),
			...(forPhone ? phoneSourceTasks(deps.waiting, queue) : []),
		]);
	}
	if (action === "sessions")
		return JSON.stringify(
			Object.values(panes)
				.filter((pane) => pane.odinTaskTitle && !pane.completed)
				.map((pane) => ({
					paneId: pane.id,
					title: pane.odinTaskTitle,
					status: pane.odinQueued ? "queued" : (pane.status ?? "idle"),
					queued: pane.odinQueued?.reason,
				})),
		);
	if (action === "history")
		return sessionHistory(args, deps.utils, deps.activeId);
	if (action === "tell-parent") return tellParent(args, panes);
	if (action === "tell") return tellSession(args, panes, deps.activeId);
	if (action === "add") {
		if (!args.text?.trim()) return "Need text.";
		const place = parseQueuePlace(args.up_next);
		if (place === null)
			return "up_next must be top, end or a place from 1 (1 is the top).";
		const due = parseDueDay(args.due);
		if (due === null) return "due must be a day as YYYY-MM-DD.";
		// Before the task is added: a project that can't be made adds nothing.
		// No project named: what a session adds goes in its own task's project,
		// and a session of a group that was made a project files what it starts
		// in that project.
		const project = args.project?.trim()
			? projectNamed(args.project)
			: args.from
				? (sessionProject(
						args.from,
						useOdinTasks.getState().tasks,
						useTaskMeta.getState().projects,
					) ??
					(args.start === "true"
						? existingProject(
								useTabsStore.getState().panes[args.from]?.odinGroup?.name,
							)
						: undefined))
				: undefined;
		if (project === null)
			return `No room for a new project (${MAX_CUSTOM_OPTIONS} at most). Use one that exists, or remove one on the Library page.`;
		const twin = retriedAdd(useOdinTasks.getState().tasks, args.text);
		if (twin) {
			const running = started(twin.paneId) || !!queued(twin.paneId);
			// Asked to start, added but never started: start it now, once.
			if (
				args.start === "true" &&
				!twin.paneId &&
				!awayProfile(args.from, deps.activeId)
			) {
				void launchTask(twin, deps, undefined, undefined, undefined, args.from);
				return `"${twin.title}" was already added a moment ago, so it wasn't added again. Started it on the board.`;
			}
			return `"${twin.title}" was already added a moment ago${running ? " and its session is on the board" : ""}, so it wasn't added${args.start === "true" ? " or started" : ""} again.`;
		}
		const earlier =
			args.start === "true" && args.open !== "true" && args.again !== "true"
				? startedTwin(useOdinTasks.getState().tasks, args.text)
				: undefined;
		if (earlier)
			return `Not added: ${twinNote(earlier, started(earlier.paneId))}`;
		const before = useOdinTasks.getState().tasks[0];
		// Asked by a session of another profile: the task goes on that
		// profile's list, not the one on screen.
		const away = awayProfile(args.from, deps.activeId);
		if (away)
			useOdinTasks
				.getState()
				.add(args.text, away, undefined, args.repo || undefined);
		else deps.add(args.text, undefined, args.repo || undefined);
		const title = args.text.trim().split("\n")[0];
		// The store puts a new task first: the one just added, as TaskBox's Start now reads it.
		// Text with no title adds nothing, and the old first task isn't this one.
		const first = useOdinTasks.getState().tasks[0];
		const added = first !== before ? first : undefined;
		let lined = "";
		// The same date the row's "+ Due" chip sets.
		if (due && added) {
			useReminders.getState().setDue(`task:${added.id}`, due, added.title);
			lined += `, due ${due}`;
		}
		if (project && added) {
			useTaskMeta.getState().setProject(`task:${added.id}`, project);
			if (args.project?.trim()) lined += `, in project ${args.project.trim()}`;
		}
		if (place !== undefined && added) {
			const key = `task:${added.id}`;
			useTaskMeta.getState().enqueueAt(key, place);
			const at = useTaskMeta.getState().queue.indexOf(key) + 1;
			lined += `, place ${at} on Up next`;
		}
		const task = args.start === "true" ? added : undefined;
		if (!task)
			return `Added "${title}" to ${away ? "this session's profile's backlog" : "the backlog"}${lined}.`;
		if (away && args.from) {
			heldStarts.push({ taskId: task.id, profileId: away, from: args.from });
			return `Added "${title}"${lined} to this session's profile. Not started yet: Odin's window is on another profile, and a session started now would run with that profile's accounts and host. Odin starts it by itself when the user is back on this session's profile. Carry on with what doesn't need it.`;
		}
		// The phone opens the new session: its paneId as JSON, once its card is up.
		// The phone's Where pick; none keeps Settings' rule.
		const onHost = args.host ? args.host === "true" : undefined;
		if (args.open === "true") return openedPane(task, deps, onHost);
		// Not awaited: a launch can sit behind the machine's capacity gate.
		void launchTask(task, deps, undefined, onHost, undefined, args.from);
		return `Added "${title}"${lined} and started it on the board.`;
	}
	// A session's own profile's schedules, whichever profile the window is on.
	const profileId = awayProfile(args.from, deps.activeId) ?? deps.activeId;
	if (action === "schedules") return listSchedules(profileId);
	if (action === "schedule")
		return args.id
			? editSchedule(args, profileId)
			: addSchedule(args, deps.add);
	if (action === "profile") {
		// The same switch as the profile menu: the window follows, feeds reload.
		if (!args.id) return "Need id.";
		const blocked = blockedMove(args.from);
		if (blocked) return blocked;
		deps.switchProfile(args.id);
		return `Switched to profile ${args.id}.`;
	}
	if (action === "done-list") {
		// The All page's Done shelf, newest first: what you put away as Done.
		const rows = Object.entries(useDoneStore.getState().done)
			.filter(([, row]) => !row.reading)
			.sort(([, a], [, b]) => b.at - a.at)
			.slice(0, 40)
			.map(([key, row]) => ({ key, ...row }));
		return JSON.stringify(rows);
	}
	if (action === "card-flags") {
		// What the phone's board cards show beside the title, as the desktop
		// card does: "Dropped: PR merged" and the unread ping. And the column it
		// sits in, with "Ping me" sessions that wait on someone else marked.
		const { dropped, column } = useCardFlags.getState();
		const { watches } = useReplyWatch.getState();
		const flags: Record<
			string,
			{ dropped?: string; ping?: string; column?: string; waiting?: true }
		> = {};
		for (const id of Object.keys(panes)) {
			const ping = unreadPing(watches, id);
			const watched = Object.values(watches).some((w) => w.paneId === id);
			const waiting = watched && !ping && column[id] === "idle";
			if (dropped[id] || ping || column[id])
				flags[id] = {
					...(dropped[id] && { dropped: `Dropped: ${dropped[id]}` }),
					...(ping && { ping }),
					...(column[id] && { column: column[id] }),
					...(waiting && { waiting: true as const }),
				};
		}
		return JSON.stringify(flags);
	}
	if (action === "star") {
		const pane = args.paneId ? panes[args.paneId] : undefined;
		if (!pane)
			return "No session with that paneId - list them with action=sessions.";
		// Set, not flipped: a retried call can't undo itself.
		const starred = args.starred === "true";
		useTabsStore.setState((state) => ({
			panes: {
				...state.panes,
				[pane.id]: { ...state.panes[pane.id], odinStarred: starred },
			},
		}));
		return `${starred ? "Starred" : "Unstarred"} ${pane.odinTaskTitle ?? pane.id}.`;
	}
	if (action === "start") {
		// The ids are the on-screen profile's tasks, not this session's.
		if (awayProfile(args.from, deps.activeId))
			return "Not started: Odin's window is on another profile than this session's, so those tasks and the sessions started for them would belong to that profile. Ask again when the user is back on this session's profile.";
		const ids = (args.ids ?? "").split(",").map((id) => id.trim());
		// The phone's Start asks these two, as the desktop's Start dialog does.
		const context = args.context ?? "";
		const onHost = args.host ? args.host === "true" : undefined;
		// The phone's Start on a feed's row: as Next in line's, already answered.
		const row = phoneSourceRow(deps.waiting, args.ids ?? "");
		if (row)
			return deps
				.startRow(row, undefined, { guidelines: context, images: [], onHost })
				.then((result) =>
					JSON.stringify(
						result.ok ? { paneId: result.paneId } : { error: result.error },
					),
				);
		const tasks = backlogOf(deps).filter((task) => ids.includes(task.id));
		if (tasks.length === 0)
			return "No backlog task has those ids - list them with action=tasks.";
		if (args.one_by_one === "true") {
			// In the order asked, after what's already lined up - a second call
			// adds to the line, it doesn't start a second one beside it.
			const line = useOneByOne.getState().ids;
			const added = ids.filter(
				(id) => !line.includes(id) && tasks.some((task) => task.id === id),
			);
			useOneByOne.setState({ ids: [...line, ...added] });
			const title = (id: string) => tasks.find((task) => task.id === id)?.title;
			return `Lined up ${added.length} to run one by one (${line.length + added.length} waiting) - Odin starts each when the last stops working: ${added.map(title).join("; ")}`;
		}
		if (args.open === "true" && tasks.length === 1)
			return openedPane(tasks[0], deps, onHost, context);
		// A task that already has an open session (Remote auto-start may have
		// started it a moment ago) gets no second one: Start another session
		// on the board is how you ask for that.
		// Read live each time: Auto-start may start one of these mid-loop.
		const running = (task: (typeof tasks)[number]) =>
			Object.values(useTabsStore.getState().panes).some(
				(pane) =>
					!pane.completed &&
					(pane.id === task.paneId ||
						!!task.paneIds?.includes(pane.id) ||
						pane.odinTaskTitle === task.title ||
						pane.odinBrief === taskPrompt(task)),
			);
		// A session asking to start work it, or another session, already ran.
		if (args.from && args.again !== "true")
			for (const task of tasks) {
				const earlier = startedTwin(
					useOdinTasks.getState().tasks.filter((other) => other.id !== task.id),
					task.title,
				);
				if (earlier)
					return `Not started: ${twinNote(earlier, started(earlier.paneId))}`;
			}
		const todo = tasks.filter((task) => !running(task));
		const skipped = tasks.filter(running);
		// Not awaited: a launch can sit behind the machine's capacity gate.
		// from: the session that asked joins the group and leads it.
		void launchUnstarted(todo, running, (task) =>
			launchTask(task, deps, undefined, undefined, undefined, args.from),
		);
		return [
			todo.length
				? `Starting ${todo.length} on the board: ${todo.map((task) => task.title).join("; ")}`
				: "",
			skipped.length
				? `Already running, not started again: ${skipped.map((task) => task.title).join("; ")}`
				: "",
		]
			.filter(Boolean)
			.join("\n");
	}
	// The backlog row's Done: off every feed, back from All tasks' Done list.
	if (action === "drop") {
		const ids = (args.ids ?? "").split(",").map((id) => id.trim());
		// The phone's Done on a feed's row: the row's own Done.
		const row = phoneSourceRow(deps.waiting, args.ids ?? "");
		if (row) {
			deps.setRowDone(row, true);
			return `Dropped 1 from the backlog (All tasks' Done list brings it back): ${row.title}`;
		}
		const tasks = backlogOf(deps).filter((task) => ids.includes(task.id));
		if (tasks.length === 0)
			return "No backlog task has those ids - list them with action=tasks.";
		const { setDone } = useDoneStore.getState();
		for (const task of tasks)
			setDone(`task:${task.id}`, {
				title: task.title,
				source: "Tasks",
				url: null,
			});
		return `Dropped ${tasks.length} from the backlog (All tasks' Done list brings them back): ${tasks.map((task) => task.title).join("; ")}`;
	}
	if (action === "night") {
		const { setOffHours } = useNextInLinePrompt.getState();
		const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
		for (const time of [args.start, args.end])
			if (time && !hhmm.test(time)) return `"${time}" isn't HH:MM.`;
		const max = args.max ? Number(args.max) : undefined;
		if (max !== undefined && !(Number.isInteger(max) && max > 0))
			return "max must be a whole number above 0.";
		const report = (refused?: string) => {
			if (args.on === "true" || args.on === "false")
				setOffHours({
					...(args.on === "false" && { enabled: false }),
					...(args.start && { start: args.start }),
					...(args.end && { end: args.end }),
					...(max && { maxSessions: max }),
				});
			const { offHours: now, nightLog } = useNextInLinePrompt.getState();
			const status = now.enabled
				? `Night Agent is on: ${now.start} to ${now.end}, at most ${now.maxSessions} sessions, one at a time from the top of Next in line.`
				: "Night Agent is off.";
			const log = nightLog
				.slice(-60)
				.map(
					(entry) => `${new Date(entry.at).toLocaleString()}  ${entry.event}`,
				);
			return `${refused ? `${refused}\n\n` : ""}${
				log.length
					? `${status}\n\nWhat it did, newest last:\n${log.join("\n")}`
					: `${status}\n\nNo night has run yet.`
			}`;
		};
		// Turning it on asks in the window first, the same as action=setting.
		if (args.on === "true" && !useNextInLinePrompt.getState().offHours.enabled)
			return writeSetting(deps.utils, {
				name: "Work the backlog overnight",
				value: "on",
			}).then((reply) =>
				report(reply.startsWith("Changed") ? undefined : reply),
			);
		return report();
	}
	if (action === "night-page") {
		// The phone's Night Agent page: the schedule, tonight's count, the nights.
		const { offHours, offHoursStarted, nightLog } =
			useNextInLinePrompt.getState();
		const paneOf = (sessionId: string) =>
			Object.values(panes).find((pane) => pane.claudeSessionId === sessionId)
				?.id;
		return JSON.stringify({
			enabled: offHours.enabled,
			start: offHours.start,
			end: offHours.end,
			maxSessions: offHours.maxSessions,
			running:
				offHours.enabled &&
				inOffHours(new Date(), offHours.start, offHours.end, offHours.timeZone),
			startedTonight: offHoursStarted,
			nights: phoneNights(nightLog, offHours, paneOf),
		});
	}
	// A session needs a secret: you type the value, it goes to Odin's main
	// process for that session, and the session hears only whether you gave it.
	if (action === "secret") {
		const pane = panes[args.paneId ?? ""];
		const title =
			pane?.userTitle ?? pane?.odinTaskTitle ?? pane?.name ?? "A session";
		const name = args.name ?? "";
		return askSecret(
			title,
			name,
			args.why ?? "",
			(value) =>
				deps.utils.client.secrets.give.mutate({
					pane: args.paneId ?? "",
					name,
					value,
				}),
			10 * 60_000,
		);
	}
	// Autopilot's guard held one of a session's own calls: you decide, here and now.
	if (action === "gsd-approve") {
		const pane = panes[args.paneId ?? ""];
		const title =
			pane?.userTitle ?? pane?.odinTaskTitle ?? pane?.name ?? "A session";
		// A question of its own (a teammate match) is asked with or without Autopilot.
		return confirmInWindow(
			args.question
				? `${title} ${args.question}`
				: `${title} wants to ${args.app ? `use ${args.app}` : "run a command"}`,
			{
				lead: args.what,
				note: `${args.question ? "" : `Autopilot paused it: ${args.why ?? "it may act in your name"}.\n`}No answer in 90 seconds means no${args.noAnswer ? `: ${args.noAnswer}` : "."}`,
				waitMs: 90_000,
			},
		).then((yes) => (yes ? "allow" : "deny"));
	}
	if (action === "guide") return odinGuide(args.q);
	if (action === "projects") return listProjects(deps.rows);
	if (action === "project") return projectAction(args, deps.rows);
	if (action === "items") return openItems(deps.rows, args.q);
	if (action === "state") return readState(args);
	if (action === "set") return writeState(args);
	if (action === "run") return runAction(args);
	if (action === "settings") return readSettings(deps.utils, args);
	if (action === "setting") return writeSetting(deps.utils, args);
	if (action === "open") {
		const screens = Object.keys(deps.router.routesByPath).filter(
			(path) => !path.includes("$"),
		);
		if (!args.to) return `Screens: ${screens.join(", ")}`;
		const blocked = blockedMove(args.from);
		if (blocked) return blocked;
		void deps.router.navigate({ to: args.to });
		return `Opened ${args.to}.`;
	}
	// `electron-run view` on a remote host: the app's screen opens in the
	// session's drawer whichever view shows it. A `!view` block opens it only
	// from the chat view, and in the terminal view `!` is bash mode.
	if (action === "view") {
		const port = Number(args.port);
		if (!args.paneId || !panes[args.paneId])
			return "No session with that paneId.";
		if (!Number.isInteger(port) || port < 1 || port > 65535 || !args.password)
			return "Need paneId, port and password.";
		showHostScreen(args.paneId, { port, password: args.password });
		return "Opened the app's screen in the session's View tab in Odin.";
	}
	// The phone's reply: resume an exited session with it, or "live".
	if (action === "phone-reply")
		return phoneReply(args.paneId ?? "", args.text ?? "");
	// The phone's Start now on a held-back session: "ok", or why it didn't.
	if (action === "start-queued")
		return phoneStart(args.paneId ?? "").then((error) => error ?? "ok");
	// The phone's Move on a remote session: "ok", or why it didn't move here.
	if (action === "move-here")
		return phoneMove(args.paneId ?? "").then((error) => error ?? "ok");
	// A `!local` block's Run on the phone: the session's Shell runs it here.
	if (action === "run-local") {
		const pane = args.paneId ? panes[args.paneId] : undefined;
		const workspaceId = useTabsStore
			.getState()
			.tabs.find((tab) => tab.id === pane?.tabId)?.workspaceId;
		if (!pane || !workspaceId || !args.command)
			return "No session with that paneId.";
		void runInSessionShell(pane.id, workspaceId, args.command, "local");
		return "ok";
	}
	// The phone's X on an action item: as the board's, it hides the item in
	// later replies, and the next message tells Claude.
	if (action === "dismiss-item") {
		if (!args.paneId || !args.item) return "Need paneId and item.";
		useDismissedActions.getState().dismiss(args.paneId, args.item);
		return "ok";
	}
	// The items dismissed in a session; `take` also hands over the ones Claude
	// hasn't been told about yet, for the phone's reply to carry.
	if (action === "dismissed") {
		const paneId = args.paneId ?? "";
		const store = useDismissedActions.getState();
		const items =
			store.panes.find((pane) => pane.paneId === paneId)?.items ?? [];
		const untold = args.take === "true" ? store.takeUntold(paneId) : [];
		return JSON.stringify({ items, untold });
	}
	// What the brief's hide moved under "Hidden", so the phone's brief hides it too.
	if (action === "hidden-links")
		return JSON.stringify(
			usePaneMeta.getState().hiddenByPane[args.paneId ?? ""] ?? [],
		);
	// The phone's hide / show on a brief link: the same list the board's uses.
	if (action === "set-hidden") {
		if (!args.paneId || !args.url) return "Need paneId and url.";
		usePaneMeta
			.getState()
			.setHidden(args.paneId, args.url, args.hidden !== "false");
		return "ok";
	}
	// The phone stopped a turn: as the board's Stop, the card leaves Working.
	if (action === "interrupted") {
		const paneId = args.paneId;
		if (!paneId || !panes[paneId]) return "No session with that paneId.";
		useTabsStore.setState((state) => ({
			panes: {
				...state.panes,
				[paneId]: {
					...state.panes[paneId],
					status: args.sent === "true" ? "idle" : "review",
				},
			},
		}));
		return "ok";
	}
	if (action === "done") {
		if (!args.paneId || !panes[args.paneId])
			return "No session with that paneId - list them with action=sessions.";
		endSessionAndRow(panes[args.paneId], deps);
		return `Marked ${panes[args.paneId].odinTaskTitle ?? args.paneId} done.`;
	}
	// The phone's Resume on a session off the board: as Task History's,
	// a new card resuming the conversation. Answers its paneId as JSON.
	if (action === "resume") {
		if (!args.sessionId || !args.cwd) return "Need sessionId and cwd.";
		const live = Object.values(panes).find(
			(pane) => pane.claudeSessionId === args.sessionId && !pane.completed,
		);
		if (live) return JSON.stringify({ paneId: live.id });
		return resumeSession(
			{
				sessionId: args.sessionId,
				cwd: args.cwd,
				title: args.title || "Session",
				prompt: args.prompt || null,
			},
			deps,
		).then((result) =>
			JSON.stringify(
				result.ok ? { paneId: result.paneId } : { error: result.error },
			),
		);
	}
	// The phone's Remind me: as the board's bell, done now and back on `day`, at `at` when it came.
	if (action === "remind") {
		const pane = args.paneId ? panes[args.paneId] : undefined;
		if (!pane || !args.day)
			return "Need the paneId of a session and a day (YYYY-MM-DD).";
		const meta = usePaneMeta.getState();
		const sessionId = pane.claudeSessionId ?? meta.sessionIdByPane[pane.id];
		const cwd = pane.cwd ?? pane.initialCwd;
		if (!sessionId || !cwd)
			return "This session has no conversation id - can't resume it later.";
		const title = pane.odinTaskTitle ?? pane.name ?? "Session";
		remindSession(
			{ sessionId, cwd, title, brief: meta.briefByPane[pane.id] },
			args.day,
			args.at,
		);
		endSessionAndRow(pane, deps);
		return `Reminding you ${args.day}${args.at ? ` ${args.at}` : ""} - ${title}.`;
	}
	return `Unknown action "${action}" - use guide, tasks, items, projects, project, start, add, schedule, schedules, star, sessions, history, tell-parent, tell, night, done, remind, resume, settings, setting, state, set, run (call a store function, e.g. store=tasks fn=remove), drop, open, api or call.`;
}
