import { toast } from "@odin/ui/sonner";
import { useEffect, useRef } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { claudeLaunch } from "renderer/stores/claude-command";
import { useTabsStore } from "renderer/stores/tabs/store";
import type { Pane } from "shared/tabs-types";
import { replyOnHost } from "../board/ChatView";
import { type PhoneReply, setPhoneReply } from "../board/phone-resume";
import { usePaneMeta } from "../hooks/usePaneMeta";

const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

export const sessionCwd = (pane: Pane) =>
	pane.cwd ?? pane.initialCwd ?? pane.odinCwd ?? undefined;

/** Opens a closed session again, with the message as its first words. */
export function useResume() {
	const utils = electronTrpc.useUtils();
	return async (pane: Pane, text: string): Promise<void> => {
		const { tabs, setPaneStatus } = useTabsStore.getState();
		const workspaceId = tabs.find((tab) => tab.id === pane.tabId)?.workspaceId;
		const sessionId =
			usePaneMeta.getState().sessionIdByPane[pane.id] ?? pane.claudeSessionId;
		if (!workspaceId || !sessionId)
			throw new Error("This session can't be opened again");
		const cwd = sessionCwd(pane);
		const command = pane.odinRemote
			? await utils.client.remoteHost.sessionCommand.mutate({
					pane: sessionId,
					odinPane: pane.id,
					repoPath: cwd ?? null,
					claudeArgs: `--resume ${sessionId}`,
					prompt: text,
					host: pane.odinRemote,
				})
			: `${cwd ? `cd ${quote(cwd)} && ` : ""}${claudeLaunch(
					pane.odinTaskTitle ?? pane.name,
					`--resume ${sessionId} ${quote(text)}`,
					pane.id,
				)}`;
		await utils.client.terminal.kill
			.mutate({ paneId: pane.id, source: "simple:resume" })
			.catch(() => {});
		await utils.client.terminal.createOrAttach.mutate({
			paneId: pane.id,
			tabId: pane.tabId,
			workspaceId,
			cwd,
			command,
			allowKilled: true,
		});
		setPaneStatus(pane.id, "working");
		await utils.terminal.listDaemonSessions.invalidate();
	};
}

/**
 * How an answer reaches a session: a closed one opens again with it, a remote
 * one gets it once Claude is drawn on the host, any other has it typed in.
 */
export const answerRoute = (
	pane: Pick<Pane, "odinRemote"> | undefined,
	alive: boolean | undefined,
): ReturnType<PhoneReply> => {
	if (!pane) return "live";
	if (alive === false) return "resumed";
	return pane.odinRemote ? "delivered" : "live";
};

/**
 * Answers sent from anywhere (a task's timeline, the phone) open a closed
 * session again or wait for its host, as the board does while it is on screen.
 */
export function useAnswersResume(
	sessionAlive: (paneId: string) => boolean | undefined,
) {
	const resume = useResume();
	const latest = useRef({ resume, sessionAlive });
	latest.current = { resume, sessionAlive };
	useEffect(() => {
		setPhoneReply((paneId, text) => {
			const pane = useTabsStore.getState().panes[paneId];
			const route = answerRoute(pane, latest.current.sessionAlive(paneId));
			if (pane && route === "resumed")
				latest.current
					.resume(pane, text)
					.catch((error) =>
						toast.error(error instanceof Error ? error.message : String(error)),
					);
			if (route === "delivered") {
				const deliver = () =>
					void replyOnHost(paneId, text, () =>
						toast.error("Your message did not reach Odin", {
							description: text,
							duration: Number.POSITIVE_INFINITY,
							action: { label: "Send again", onClick: deliver },
						}),
					);
				deliver();
			}
			return route;
		});
		return () => setPhoneReply(null);
	}, []);
}
