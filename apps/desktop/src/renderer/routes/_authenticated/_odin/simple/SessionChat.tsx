import { toast } from "@odin/ui/sonner";
import { useState } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useTabsStore } from "renderer/stores/tabs/store";
import type { Pane } from "shared/tabs-types";
import { ChatView, interruptClaude } from "../board/ChatView";
import { usePaneMeta } from "../hooks/usePaneMeta";
import { Empty } from "./ui";
import { useOpenInFull } from "./use-open-in-full";
import { sessionCwd, useResume } from "./use-resume";

/** Stops what Odin does on a task now. The session stays, for your next words. */
export function useStop() {
	const utils = electronTrpc.useUtils();
	return async (paneId: string) => {
		const sent = await interruptClaude(
			utils.client.terminal.write.mutate,
			utils.client.terminal.readScreen.query,
			paneId,
		);
		useTabsStore.getState().setPaneStatus(paneId, sent ? "idle" : "review");
	};
}

/**
 * The whole conversation with Odin on one task: the board's own chat view, so
 * replies, action items and approvals work the same. A closed session opens
 * again with the message you write.
 */
export function SessionChat({ pane, alive }: { pane: Pane; alive: boolean }) {
	const stop = useStop();
	const resume = useResume();
	const openInFull = useOpenInFull();
	const [resuming, setResuming] = useState(false);
	const workspaceId = useTabsStore(
		(s) => s.tabs.find((tab) => tab.id === pane.tabId)?.workspaceId,
	);
	const sessionId =
		usePaneMeta((s) => s.sessionIdByPane[pane.id]) ?? pane.claudeSessionId;
	if (!workspaceId || !sessionId) return <Empty>Odin is starting...</Empty>;

	return (
		<ChatView
			key={pane.id}
			paneId={pane.id}
			sessionId={sessionId}
			cwd={sessionCwd(pane)}
			workspaceId={workspaceId}
			working={pane.status === "working"}
			noTerminal
			placeholder="Tell Odin something"
			{...(alive
				? {
						onShowTerminal: () => openInFull(pane.id),
						onStop: () => stop(pane.id),
					}
				: {
						onResumeWith: resuming
							? undefined
							: (text: string) => {
									setResuming(true);
									resume(pane, text)
										.catch((error) =>
											toast.error(
												error instanceof Error ? error.message : String(error),
											),
										)
										.finally(() => setResuming(false));
								},
						resuming,
					})}
		/>
	);
}
