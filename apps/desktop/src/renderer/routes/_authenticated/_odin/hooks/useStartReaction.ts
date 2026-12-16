import { toast } from "@odin/ui/sonner";
import type { ReactionRow } from "lib/trpc/routers/slack";
import { useEffect, useRef } from "react";
import { useLaunchTaskSession } from "renderer/hooks/useLaunchTaskSession";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { emojify } from "renderer/lib/emoji";
import { useTabsStore } from "renderer/stores/tabs/store";
import { sentryRefs } from "shared/sentry-refs";
import { askSessionContext } from "../components/SessionContextDialog";
import { buildThreadPrompt } from "../thread-prompt";
import { useOdinFeeds } from "./useOdinFeeds";
import { useOdinWorkspace } from "./useOdinWorkspace";
import { usePaneMeta } from "./usePaneMeta";

/**
 * Start a session on a queued Slack message - the Reactions page's Start
 * button and the :robot_face: auto-launcher both come through here. Resolves
 * to the new pane id, or null after toasting why it couldn't start.
 */
export function useStartReaction() {
	const { reactions } = useOdinFeeds();
	const { ensureWorkspace } = useOdinWorkspace();
	const { launch, isLaunching, launchingKey } = useLaunchTaskSession();
	const markStarted = electronTrpc.slack.markStarted.useMutation({
		onSuccess: () => void reactions.refetch(),
	});

	const start = async (
		row: ReactionRow,
		auto = false,
	): Promise<string | null> => {
		if (!row.permalink) {
			toast.error("No Slack link for this message");
			return null;
		}
		// An auto-start has nobody to ask.
		const context = auto ? {} : await askSessionContext(row.title);
		if (!context) return null;
		const ensured = await ensureWorkspace();
		if (!ensured.ok) {
			toast.error(ensured.error);
			return null;
		}
		const result = await launch({
			...context,
			key: row.id,
			workspaceId: ensured.workspace.id,
			title: row.title,
			description: buildThreadPrompt(row.permalink, row.title, row.text),
			contact: row.authorName,
			// The whole message: the title is a few words, or the first line cut.
			brief: row.text || row.title,
			pageId: row.id,
			source: "reactions",
			...(auto ? { tags: ["auto-started"] } : {}),
		});
		if (!result.ok) {
			toast.error(result.error);
			return null;
		}
		markStarted.mutate({ id: row.id });
		usePaneMeta.getState().setTitle(result.paneId, row.title);
		usePaneMeta.getState().setSessionId(result.paneId, result.sessionId);
		usePaneMeta.getState().setPaneForPage(row.id, result.paneId);
		return result.paneId;
	};

	return { start, isLaunching, launchingKey };
}

/**
 * Start every message I put the launch reaction on, as the poll finds them.
 * Mounted in the Odin shell so it runs whichever view is open. Doesn't steal
 * focus: the card lands on the board and a toast says so.
 */
export function useSlackAutoLaunch(): void {
	const { reactions } = useOdinFeeds();
	const { start } = useStartReaction();
	const claim = electronTrpc.slack.claimLaunch.useMutation();
	// Once per row per app run: a failed launch toasts once instead of every poll.
	const tried = useRef(new Set<string>());
	const rows = reactions.data?.rows;

	// biome-ignore lint/correctness/useExhaustiveDependencies: start is rebuilt every render; rows is the trigger
	useEffect(() => {
		void (async () => {
			for (const row of rows ?? []) {
				// Older main process (pre-restart) doesn't send the flag at all.
				if (!row.autoLaunch || tried.current.has(row.id)) continue;
				tried.current.add(row.id);
				// The main process hands each row out once. This window's memory
				// above is gone after a remount or reload, and a remote launch is
				// slow enough for one to land before the row reads as started.
				const claimed = await claim
					.mutateAsync({ id: row.id })
					.then((r) => r.claimed)
					.catch(() => false);
				if (!claimed) continue;
				// Started before the main process restarted: its card is still up.
				if (paneOnPage(row.id)) continue;
				const twin = sessionOnSameIssue(row.text);
				if (twin) {
					toast.info(
						`Not started from Slack: "${twin}" is on the same Sentry issue`,
					);
					continue;
				}
				if (await start(row, true))
					toast.success(`Started from Slack: ${emojify(row.title)}`);
			}
		})();
	}, [rows]);
}

/** A live card already started from this Slack row. */
function paneOnPage(pageId: string): boolean {
	return Object.values(useTabsStore.getState().panes).some(
		(p) => !p.completed && p.odinPageId === pageId,
	);
}

/**
 * The live session already on a Sentry issue this message links to. Sentry
 * posts an alert to a channel and DMs it too, so reacting to both would start
 * two agents on one error.
 */
function sessionOnSameIssue(text: string): string | null {
	const issues = new Set(sentryRefs(text));
	if (!issues.size) return null;
	const pane = Object.values(useTabsStore.getState().panes).find(
		(p) =>
			!p.completed &&
			sentryRefs(p.odinTaskTitle, p.odinBrief).some((ref) => issues.has(ref)),
	);
	return pane ? (pane.odinTaskTitle ?? pane.name) : null;
}
