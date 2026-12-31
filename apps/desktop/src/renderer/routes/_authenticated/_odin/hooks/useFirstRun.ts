import { useEffect, useMemo } from "react";
import { useLaunchTaskSession } from "renderer/hooks/useLaunchTaskSession";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { useClaudeCommand } from "renderer/stores/claude-command";
import { useStartingPanes } from "renderer/stores/starting-panes";
import { useTabsStore } from "renderer/stores/tabs/store";
import {
	type FirstOffer,
	type FirstRunSeen,
	type FirstTask,
	type GettingStartedProgress,
	plan,
	seenFromGettingStarted,
} from "shared/first-run";
import { profileOf } from "shared/odin-profile";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useOdinProfile } from "./useOdinProfile";
import { taskPrompt, useMyTasks, useOdinTasks } from "./useOdinTasks";
import { useOdinWorkspace } from "./useOdinWorkspace";
import { launchErrorMessage } from "./useStartTask";

/** The Get started card's store, converted once: its version 0 was a checklist. */
const useSeen = create<{
	profiles: Record<string, FirstRunSeen | undefined>;
	update: (profileId: string, patch: FirstRunSeen) => void;
}>()(
	persist(
		(set) => ({
			profiles: {},
			update: (profileId, patch) =>
				set((s) => ({
					profiles: {
						...s.profiles,
						[profileId]: { ...s.profiles[profileId], ...patch },
					},
				})),
		}),
		{
			name: "odin-getting-started",
			version: 1,
			migrate: (old) => {
				const { profiles = {} } = (old ?? {}) as {
					profiles?: Record<string, GettingStartedProgress>;
				};
				return {
					profiles: Object.fromEntries(
						Object.entries(profiles).map(([id, progress]) => [
							id,
							seenFromGettingStarted(progress),
						]),
					),
				};
			},
		},
	),
);

/** The start of the first task: under way, or why it failed (until Try again). */
const useStart = create<{ busy: boolean; error: string | null }>(() => ({
	busy: false,
	error: null,
}));

/** A session younger than this may not be in the list of live ones yet. */
const LISTED_AFTER_MS = 6_000;

/** The active profile's facts, and the plan they give (shared/first-run.ts). */
export function useFirstRun() {
	const { activeId, isLoading } = useOdinProfile();
	const seen = useSeen((s) => s.profiles[activeId]);
	const first = seen?.first;
	// Until the profile is known, someone past the first run keeps their board.
	const anyStarted = useSeen((s) =>
		Object.values(s.profiles).some((profile) => profile?.started),
	);
	const { todos, automations } = useMyTasks();
	const customClaude = useClaudeCommand((s) => s.commands.length > 0);
	const sessions = useTabsStore(
		(s) =>
			Object.values(s.panes).filter(
				(pane) =>
					pane.type === "terminal" &&
					!!pane.odinTaskTitle &&
					profileOf(pane.odinProfile) === activeId,
			).length,
	);
	const { busy, error } = useStart();

	const facts = electronTrpc.system.firstRunFacts.useQuery(
		{ profileId: activeId },
		{
			enabled: !isLoading && !seen?.started,
			refetchOnWindowFocus: "always",
			// While a sign-in or Git is awaited, or a check gave no answer. In the
			// background too: the browser you sign in with is in front of Odin.
			refetchInterval: ({ state: { data } }) =>
				first ||
				data?.claude === "unknown" ||
				data?.git === "unknown" ||
				data?.connections === null
					? 3_000
					: false,
			refetchIntervalInBackground: true,
		},
	);
	const computer = facts.data ?? null;

	const firstPane = useTabsStore((s) =>
		first?.paneId ? s.panes[first.paneId] : undefined,
	);
	const isFirstStarting = useStartingPanes(
		(s) => !!first?.paneId && s.ids.includes(first.paneId),
	);
	const daemon = electronTrpc.terminal.listDaemonSessions.useQuery(undefined, {
		enabled: !!first?.paneId,
		refetchInterval: 5_000,
	});
	const hasAnswered =
		firstPane?.status === "review" || firstPane?.status === "permission";
	const firstStopped =
		!!firstPane &&
		!hasAnswered &&
		!isFirstStarting &&
		!busy &&
		!firstPane.odinQueued &&
		!!daemon.data &&
		daemon.dataUpdatedAt - (first?.startedAt ?? 0) > LISTED_AFTER_MS &&
		!daemon.data.sessions.some(
			(session) => session.sessionId === firstPane.id && session.isAlive,
		);

	const tasks =
		todos.filter((task) => task.id !== first?.taskId).length +
		automations.filter((task) => !task.builtin).length;
	const result = useMemo(
		() =>
			plan(
				{ computer, sessions, tasks, customClaude, firstStopped },
				seen,
				Date.now(),
			),
		[computer, sessions, tasks, customClaude, firstStopped, seen],
	);
	const stage = !isLoading ? result.stage : anyStarted ? "board" : "checking";

	return {
		...result,
		stage,
		/** The welcome screen has the board's place. */
		isWelcome: stage !== "board" && stage !== "checking",
		computer,
		refetch: facts.refetch,
		activeId,
		isLoading,
		seen,
		first,
		/** The first task's session answered, or its card is gone. */
		isFirstOver: !!first?.paneId && (!firstPane || hasAnswered),
		/** In use for certain, not only because a check gave no answer. */
		isUsed:
			sessions > 0 ||
			tasks > 0 ||
			(!!computer?.hasHistory && !first) ||
			(!seen && !!computer?.connections),
		busy,
		error,
	};
}

/** What the user does with the first task. */
export function useFirstTask() {
	const { activeId } = useOdinProfile();
	const { add, remove, setPane } = useMyTasks();
	const update = useSeen((s) => s.update);
	const { ensureWorkspace } = useOdinWorkspace();
	const { launch } = useLaunchTaskSession();

	/**
	 * Keep the task: it goes on the list, and FirstRunRunner starts it once
	 * nothing is missing. `text` is what the user wrote: a task of their own, or
	 * more for the offer they picked. False when there is no task in it.
	 */
	const keep = async (
		offer: FirstOffer,
		text: string,
		odinFolder: string,
	): Promise<boolean> => {
		if (offer.base === odinFolder)
			await electronTrpcClient.system.makeOdinFolder.mutate();
		const more = text.trim() && `\nFrom me:\n${text.trim()}`;
		const taskId = add(
			offer.id === "own"
				? text
				: [offer.title, offer.brief, more].filter(Boolean).join("\n"),
			undefined,
			offer.repo,
		);
		if (!taskId) return false;
		const { base, repo, needsGit, onlyHere, sessionId } = offer;
		useStart.setState({ error: null });
		update(activeId, {
			first: { taskId, base, repo, needsGit, onlyHere, sessionId },
		});
		return true;
	};

	const start = async (first: FirstTask) => {
		const task = useOdinTasks
			.getState()
			.tasks.find(({ id }) => id === first.taskId);
		if (!task || useStart.getState().busy) return;
		useStart.setState({ busy: true, error: null });
		try {
			const ensured = await ensureWorkspace(first.base, {
				askForFolder: false,
			});
			if (!ensured.ok) throw new Error(ensured.error);
			const result = await launch({
				key: task.id,
				workspaceId: ensured.workspace.id,
				title: task.title,
				description: task.notes || null,
				brief: taskPrompt(task),
				skill: task.skill,
				repoPath: first.repo,
				resumeSessionId: first.sessionId,
				carryOn: !!first.sessionId,
				onHost: first.onlyHere ? false : undefined,
			});
			if (!result.ok) throw new Error(result.error);
			setPane(task.id, result.paneId);
			update(activeId, {
				started: true,
				first: { ...first, paneId: result.paneId, startedAt: Date.now() },
			});
			useStart.setState({ busy: false });
		} catch (error) {
			console.error("[first-run] the first task did not start:", error);
			useStart.setState({ busy: false, error: launchErrorMessage(error) });
		}
	};

	return {
		keep,
		start,
		/** Off the list, and back to the offers. */
		drop: (first: FirstTask) => {
			useStart.setState({ error: null });
			update(activeId, { first: undefined });
			remove(first.taskId);
		},
		connected: () => update(activeId, { connected: true }),
		/** Past the welcome screen with no task. */
		skip: () => update(activeId, { started: true }),
	};
}

/**
 * Starts the kept task once nothing is missing, whichever screen you are on,
 * and writes down what a profile is past. Mounted once, by the layout.
 */
export function FirstRunRunner() {
	const {
		stage,
		first,
		isFirstOver,
		seen,
		isUsed,
		activeId,
		isLoading,
		busy,
		error,
	} = useFirstRun();
	const { start } = useFirstTask();
	const update = useSeen((s) => s.update);
	const hasTask = useOdinTasks((s) =>
		s.tasks.some((task) => task.id === first?.taskId),
	);

	// biome-ignore lint/correctness/useExhaustiveDependencies: start is new on every render
	useEffect(() => {
		if (stage === "start" && first && hasTask && !busy && !error)
			void start(first);
	}, [stage, first, hasTask, busy, error]);

	useEffect(() => {
		// A launch puts its card up before it can fail, so wait for its end.
		if (isLoading || busy || error) return;
		// Over, or its task was deleted while it waited.
		if (isFirstOver || (first && !first.paneId && !hasTask))
			update(activeId, { first: undefined });
		else if (!seen?.started && isUsed) update(activeId, { started: true });
		else if (!seen && stage === "connect") update(activeId, {});
	}, [
		isLoading,
		busy,
		error,
		isFirstOver,
		first,
		hasTask,
		seen,
		isUsed,
		stage,
		activeId,
		update,
	]);
	return null;
}
