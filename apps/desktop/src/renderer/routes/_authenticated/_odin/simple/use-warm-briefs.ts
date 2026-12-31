import { useEffect } from "react";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { sessionIdOf } from "../hooks/on-screen";
import type { SimpleRow } from "./use-simple-rows";

/**
 * Writes the open tasks' briefs in the background, as the Dev Board does while
 * it is on screen, so Sum it up and Brief have their words before you ask. A
 * session that stops is asked for at once.
 */
export function useWarmBriefs(rows: SimpleRow[]) {
	const sessions = rows
		.flatMap(({ pane, status }) => {
			const id = pane && sessionIdOf(pane);
			return id ? [status === "progress" ? id : `${id}:settled`] : [];
		})
		.sort()
		.join(",");
	useEffect(() => {
		if (!sessions) return;
		const entries = sessions.split(",").map((entry) => entry.split(":"));
		const warm = () =>
			void electronTrpcClient.terminal.warmClaudeSessionBriefs
				.mutate({
					sessionIds: entries.map(([id]) => id),
					settled: entries.flatMap(([id, settled]) => (settled ? [id] : [])),
				})
				.catch(() => {});
		warm();
		const timer = setInterval(warm, 60_000);
		return () => clearInterval(timer);
	}, [sessions]);
}
