import { useEffect, useRef } from "react";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { setAwayMessageSender } from "renderer/stores/group-updates";
import { useTabsStore } from "renderer/stores/tabs/store";
import { inputBoxEmpty, odinScreenStatus } from "shared/odin-screen-status";
import { memberNoteTarget, sessionMessage } from "shared/session-group";
import { typeIntoClaude } from "../board/ChatView";
import { useResume } from "../simple/use-resume";
import { usePaneMeta } from "./usePaneMeta";

/** The note one session's message to another is typed as. */
export function sessionNote(from: string, to: string, text: string): string {
	const { panes } = useTabsStore.getState();
	const { sessionIdByPane, titleByPane } = usePaneMeta.getState();
	const pane = panes[from];
	return sessionMessage({
		paneId: from,
		title:
			pane?.odinTaskTitle ??
			titleByPane[from] ??
			pane?.userTitle ??
			pane?.name ??
			"Session",
		text,
		group:
			memberNoteTarget(panes, from) === to ? pane?.odinGroup?.name : undefined,
		// The transcript path only helps a session on the same machine.
		sessionId:
			panes[to]?.odinRemote === pane?.odinRemote
				? (pane?.claudeSessionId ?? sessionIdByPane[from])
				: undefined,
	});
}

/** Types a note into a live session once its prompt is free, a minute at most. */
export async function typeWhenFree(paneId: string, note: string) {
	for (let waited = 0; waited < 60_000; waited += 2_000) {
		const text = await electronTrpcClient.terminal.readScreen
			.query({ paneId })
			.then((result) => result.text)
			.catch(() => null);
		const status = text ? odinScreenStatus(text) : undefined;
		if (
			text &&
			(status === "review" || status === "working") &&
			inputBoxEmpty(text)
		) {
			await typeIntoClaude(
				(input) => electronTrpcClient.terminal.write.mutate(input),
				paneId,
				note,
			);
			return;
		}
		await new Promise((done) => setTimeout(done, 2_000));
	}
	console.warn(`[odin] session ${paneId} never free for a note`);
}

/**
 * Sends sessions' messages to each other while the board, which does it when
 * it is on screen, is not: another page is open, or Simple mode is on. One at
 * a time, so two messages to a closed session don't race one resume.
 */
export function useAwayMessages() {
	const resume = useRef(useResume());
	useEffect(() => {
		let chain = Promise.resolve();
		setAwayMessageSender((from, to, text) => {
			chain = chain
				.then(async () => {
					const pane = useTabsStore.getState().panes[to];
					if (!pane || pane.odinParked) return;
					const note = sessionNote(from, to, text);
					const { sessions } =
						await electronTrpcClient.terminal.listDaemonSessions.query();
					if (sessions.some((s) => s.sessionId === to && s.isAlive))
						await typeWhenFree(to, note);
					else await resume.current(pane, note);
				})
				.catch((error) =>
					console.warn("[odin] session message failed:", error),
				);
		});
		return () => setAwayMessageSender(null);
	}, []);
}
