import { toast } from "@odin/ui/sonner";
import { useLaunchTaskSession } from "renderer/hooks/useLaunchTaskSession";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { useTabsStore } from "renderer/stores/tabs/store";
import type { Pane } from "shared/tabs-types";
import { type AllItem, paneMatchRule } from "../all/all-items";
import {
	applyManualMerges,
	mergeOrder,
	mergeTicked,
} from "../all/manual-merges";
import type { TaskRows } from "../all/TaskTable";
import { useTaskMeta } from "../all/task-meta";
import { withTranscripts } from "../board/merge-transcripts";
import { mergePrompt } from "../board/session-pick";
import { sessionIdOf } from "../hooks/on-screen";
import { endSession } from "../hooks/useDone";
import { useMyTasks } from "../hooks/useOdinTasks";
import { usePaneMeta } from "../hooks/usePaneMeta";
import { usePendingFocus } from "../hooks/usePendingFocus";
import { launchTask } from "./start-task";
import { sessionCwd } from "./use-resume";
import type { SimpleRow } from "./use-simple-rows";

/** The sessions that end with a task: the one it shows, and older ones started on it. */
export const sessionsOn = ({
	item,
	pane,
}: Pick<SimpleRow, "item" | "pane">): Pane[] => {
	const started = Object.values(useTabsStore.getState().panes).filter(
		(each) =>
			item &&
			each.id !== pane?.id &&
			!each.completed &&
			// By id only: another task can have the same title.
			["paneIds", "pageId"].includes(paneMatchRule(each, item) ?? ""),
	);
	return [...(pane ? [pane] : []), ...started];
};

/**
 * Where the merged session runs: with the ones it carries on when they share
 * one place, since their checkouts are there. Else where new sessions go.
 */
export function placeOfMerge(panes: readonly Pick<Pane, "odinRemote">[]): {
	onHost?: boolean;
	onHostName?: string;
} {
	const [place, ...others] = new Set(panes.map((pane) => pane.odinRemote));
	if (others.length) return {};
	return place ? { onHost: true, onHostName: place } : { onHost: false };
}

interface Merged {
	row: SimpleRow;
	pane: Pane;
	workspaceId?: string;
	sessionId?: string;
	brief: string | null;
}

/**
 * Merges tasks Odin already worked on: one new session carries on every
 * session on them, on the task that stays. The old ones end only once it has
 * started, so a start that fails changes nothing.
 */
export function useMergeSessions(tasks: TaskRows) {
	const { launch } = useLaunchTaskSession();
	const { setPane } = useMyTasks();

	/** On the task that stays, or on no task when none of the rows has one. */
	const start = async (items: AllItem[], merged: Merged[]) => {
		const parts = await withTranscripts(
			await Promise.all(
				merged.map(async ({ row, pane, sessionId, brief }) => ({
					title: row.title,
					brief,
					sessionId,
					status: sessionId
						? await electronTrpcClient.terminal.lastClaudeSessionBrief
								.query({ sessionId })
								.then((last) => last?.status ?? undefined)
								.catch(() => undefined)
						: undefined,
					cwd: sessionCwd(pane),
				})),
			),
		);
		const prompt = mergePrompt(parts);
		const place = placeOfMerge(merged.map(({ pane }) => pane));
		const order = mergeOrder(items);
		const head = applyManualMerges(
			items,
			[order],
			useTaskMeta.getState().notes,
		).find((item) => item.key === order[0]);
		if (head) {
			const description = [head.launch.description, prompt]
				.filter(Boolean)
				.join("\n\n");
			return launchTask(
				{ ...head, launch: { ...head.launch, description } },
				tasks,
				{ guidelines: "", images: [], ...place },
			);
		}
		const [first] = merged;
		if (!first?.workspaceId) throw new Error("These sessions can't be merged");
		const result = await launch({
			key: `merge:${merged
				.map(({ pane }) => pane.id)
				.sort()
				.join(",")}`,
			workspaceId: first.workspaceId,
			title: prompt.split("\n")[0] ?? "",
			description: prompt,
			repoPath: sessionCwd(first.pane),
			brief: prompt,
			...place,
		});
		if (!result.ok) toast.error(result.error);
		return result;
	};

	const bringBack = async (each: Merged) => {
		const { row, pane, workspaceId, sessionId, brief } = each;
		if (!sessionId || !workspaceId) return;
		const cwd = sessionCwd(pane);
		if (cwd)
			await electronTrpcClient.repos.reviveSessionWorktree
				.mutate({ path: cwd, sessionId })
				.catch(() => {});
		const result = await launch({
			workspaceId,
			title: pane.odinTaskTitle ?? row.title,
			description: null,
			resumeSessionId: sessionId,
			repoPath: cwd,
			brief,
		});
		if (!result.ok) return void toast.error(result.error);
		if (row.item?.source === "Tasks")
			setPane(row.item.launch.key, result.paneId);
	};

	return async (rows: SimpleRow[], onMerged: () => void): Promise<void> => {
		const { briefByPane } = usePaneMeta.getState();
		const { tabs } = useTabsStore.getState();
		// Read now: the new session is on the task that stays too.
		const merged = rows.flatMap((row) =>
			sessionsOn(row).map(
				(pane): Merged => ({
					row,
					pane,
					workspaceId: tabs.find((tab) => tab.id === pane.tabId)?.workspaceId,
					sessionId: sessionIdOf(pane),
					brief: pane.odinBrief ?? briefByPane[pane.id] ?? null,
				}),
			),
		);
		const items = rows.flatMap((row) => row.item ?? []);
		const id = toast.loading(`Merging ${rows.length} tasks into one...`);
		const started = await start(items, merged).catch((error: unknown) => {
			toast.error(error instanceof Error ? error.message : String(error));
			return { ok: false as const };
		});
		if (!started.ok) return void toast.dismiss(id);
		const split = mergeTicked(items);
		for (const { pane } of merged) endSession(pane.id);
		onMerged();
		usePendingFocus.getState().focus(started.paneId);
		toast.success(`Merged ${rows.length} tasks into one`, {
			id,
			description: "One new session carries their work on",
			// Longer than most: the only way back once the old sessions ended.
			duration: 15_000,
			action: {
				label: "Undo",
				onClick: async () => {
					split?.();
					endSession(started.paneId);
					for (const each of merged) await bringBack(each);
				},
			},
		});
	};
}
