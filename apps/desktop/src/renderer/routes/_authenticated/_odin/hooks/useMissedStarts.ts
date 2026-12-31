import { useEffect } from "react";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { useTabsStore } from "renderer/stores/tabs/store";
import { lastAgentHookAt } from "renderer/stores/tabs/useAgentHookListener";
import { repairMissedStarts } from "./missed-starts";

const READ_MS = 5_000;

/** For every shell: the board's own scan is slower, and Simple mode has no board. */
export function useMissedStarts() {
	useEffect(() => {
		const sawSpinner = new Set<string>();
		let isReading = false;
		const timer = setInterval(() => {
			// A slow pass is not joined by the next: two reads must be 5s apart.
			if (isReading) return;
			isReading = true;
			void repairMissedStarts(sawSpinner, {
				panes: () => useTabsStore.getState().panes,
				readScreen: async (paneId) =>
					(await electronTrpcClient.terminal.readScreen.query({ paneId }))
						.text ?? "",
				lastHookAt: (paneId) => lastAgentHookAt.get(paneId) ?? 0,
				setWorking: (paneId) =>
					useTabsStore.getState().setPaneStatus(paneId, "working"),
			}).finally(() => {
				isReading = false;
			});
		}, READ_MS);
		return () => clearInterval(timer);
	}, []);
}
