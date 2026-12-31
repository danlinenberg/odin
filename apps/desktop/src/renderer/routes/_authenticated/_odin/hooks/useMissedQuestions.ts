import { useEffect } from "react";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { useTabsStore } from "renderer/stores/tabs/store";
import { lastAgentHookAt } from "renderer/stores/tabs/useAgentHookListener";
import { missedQuestion, odinScreenStatus } from "shared/odin-screen-status";
import { parseScreenMenu } from "../board/screen-menu";

const READ_MS = 5_000;

/** For every shell: the board's own scan is slower, and Simple mode has no board. */
export function useMissedQuestions() {
	useEffect(() => {
		const askedBefore = new Set<string>();
		const read = async (paneId: string) => {
			const screen = await electronTrpcClient.terminal.readScreen
				.query({ paneId })
				.then(({ text }) => text ?? "")
				.catch(() => "");
			const { panes, setPaneStatus } = useTabsStore.getState();
			const pane = panes[paneId];
			const status = parseScreenMenu(screen)
				? odinScreenStatus(screen)
				: undefined;
			if (
				missedQuestion(
					status,
					pane?.status,
					askedBefore.has(paneId),
					Date.now() -
						Math.max(pane?.odinStatusAt ?? 0, lastAgentHookAt.get(paneId) ?? 0),
				)
			)
				setPaneStatus(paneId, "permission");
			if (status === "permission") askedBefore.add(paneId);
			else askedBefore.delete(paneId);
		};
		const timer = setInterval(() => {
			for (const pane of Object.values(useTabsStore.getState().panes))
				if (pane.status === "working" && pane.odinTaskTitle && !pane.odinQueued)
					void read(pane.id);
		}, READ_MS);
		return () => clearInterval(timer);
	}, []);
}
