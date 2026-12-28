import { toast } from "@odin/ui/sonner";
import { useMemo } from "react";
import { emojify } from "renderer/lib/emoji";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { useClaudeCommand } from "renderer/stores/claude-command";
import {
	type DoneRow,
	doneChecker,
	doneKeysOf,
	useDoneStore,
} from "renderer/stores/done";
import { useTabsStore } from "renderer/stores/tabs/store";
import { CROW_TAG } from "shared/odin-tags";
import { useReminders } from "../components/Reminders";
import { useReplyWatch } from "../components/ReplyWatch";
import { useBacklogReview } from "./useBacklogReview";
import { useSetSlackDone } from "./useOdinFeeds";
import { useOdinProfile } from "./useOdinProfile";
import { usePaneMeta } from "./usePaneMeta";

/** What Done needs off a row: its All-feed key, and enough to list it later. */
export interface Doable {
	key: string;
	title: string;
	source: string;
	url?: string | null;
	/** The same task in other feeds, merged into this row: Done goes to all. */
	also?: Doable[];
}

/**
 * A session's Done: kill its PTY and take it off the board. Task History
 * resumes it from Claude's transcript on disk. Remote Control ends with the
 * PTY, and the pane leaves the Selected sessions list. A session on the
 * remote host ends there too: killing the PTY only detaches from its tmux.
 * Its worktree goes with it: at once on the host, an hour later here.
 */
export function endSession(paneId: string) {
	const pane = useTabsStore.getState().panes[paneId];
	const sessionId =
		pane?.claudeSessionId ?? usePaneMeta.getState().sessionIdByPane[paneId];
	if (pane?.odinRemote && sessionId)
		electronTrpcClient.remoteHost.endSession
			.mutate({ sessionId, host: pane.odinRemote })
			.catch((error) => console.warn("[remote] could not end:", error));
	// Here its worktree goes an hour later, so an Undo finds it as it was.
	else if (sessionId && !pane?.odinTags?.includes(CROW_TAG))
		electronTrpcClient.repos.sessionDone
			.mutate({ sessionId })
			.catch((error) => console.warn("[done] worktree not queued:", error));
	if (pane?.odinRemote)
		void electronTrpcClient.remoteHost.closeForwards
			.mutate({ paneId })
			.catch(() => {});
	useTabsStore.getState().removePane(paneId);
	usePaneMeta.getState().forgetPane(
		paneId,
		sessionId,
		{ odinStarred: pane?.odinStarred, odinPriority: pane?.odinPriority },
		// Done is done: nothing pings about it, unless it is resumed.
		useReplyWatch.getState().release(paneId),
	);
	useReminders.getState().clear(`session:${paneId}`);
	useClaudeCommand.setState((s) => ({
		remotePanes: s.remotePanes.filter((id) => id !== paneId),
	}));
}

/**
 * Done on a ClickUp task closes it in ClickUp too (its list's closed or done
 * status). One way: Undo, or Done taken back, leaves ClickUp as it is. When
 * ClickUp can't be updated the row stays Done in Odin and a toast says so.
 */
export function closeInClickup(key: string, title: string) {
	if (!key.startsWith("clickup:")) return;
	electronTrpcClient.work.closeClickupTask
		.mutate({ id: key.slice("clickup:".length) })
		.catch((error: unknown) =>
			toast.error(`ClickUp wasn't updated - ${title.slice(0, 60)}`, {
				description: `Done in Odin only. ${
					error instanceof Error ? error.message : String(error)
				}`,
			}),
		);
}

/**
 * Done - the one way a row leaves a feed. From any feed, Next in line or a
 * Review drop, it's the same list, so a row put away in one place is gone
 * from all of them, and All tasks' Done list can bring it back.
 */
export function useDone() {
	const done = useDoneStore((s) => s.done);
	const setDone = useDoneStore((s) => s.setDone);
	const { activeId } = useOdinProfile();
	const slackDone = useSetSlackDone();
	const isDone = useMemo(() => doneChecker(done), [done]);

	const mark = (item: Doable, on: boolean, reading = false) => {
		if (on)
			setDone(item.key, {
				title: item.title,
				source: item.source,
				url: item.url ?? null,
				profileId: activeId,
				...(reading && { reading }),
			});
		else
			for (const key of doneKeysOf(useDoneStore.getState().done, item))
				setDone(key, null);
		// A ClickUp task is finished in ClickUp too; reading material isn't.
		if (on && !reading) closeInClickup(item.key, item.title);
		// Slack has a Done of its own (Odin-only, shared with the Slack feed).
		if (item.key.startsWith("slack:"))
			slackDone.mutate({ id: item.key.slice("slack:".length), done: on });
		// A Review drop undone goes back among the rows still to decide.
		if (!on) useBacklogReview.getState().unnoteDropped(activeId, item.key);
		for (const copy of item.also ?? []) mark(copy, on, reading);
	};

	// Newest first. Reading material is a Done that isn't finished: off every
	// queue the same way, listed apart.
	const rows = useMemo(
		() =>
			Object.entries(done)
				.map(([key, row]): DoneRow & { key: string } => ({ key, ...row }))
				.sort((a, b) => b.at - a.at),
		[done],
	);

	return {
		isDone,
		recent: useMemo(() => rows.filter((row) => !row.reading), [rows]),
		reading: useMemo(() => rows.filter((row) => row.reading), [rows]),
		markReading: (item: Doable) => {
			mark(item, true, true);
			toast.success(`Reading material - ${emojify(item.title).slice(0, 60)}`, {
				action: { label: "Undo", onClick: () => mark(item, false) },
			});
		},
		markDone: (item: Doable) => {
			mark(item, true);
			toast.success(`Done - ${emojify(item.title).slice(0, 60)}`, {
				action: { label: "Undo", onClick: () => mark(item, false) },
			});
		},
		undo: (item: Doable) => mark(item, false),
		/** Done without a toast - for a caller that shows its own. */
		set: mark,
	};
}
