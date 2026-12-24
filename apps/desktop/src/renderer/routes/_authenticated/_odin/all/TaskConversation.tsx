import { toast } from "@odin/ui/sonner";
import { type ReactNode, useState } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { claudeLaunch } from "renderer/stores/claude-command";
import { useTabsStore } from "renderer/stores/tabs/store";
import type { Pane } from "shared/tabs-types";
import { ChatView, interruptClaude } from "../board/ChatView";
import { usePaneMeta } from "../hooks/usePaneMeta";

const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

const Waiting = ({ children }: { children: ReactNode }) => (
	<p className="p-4 text-[13px] text-muted-foreground">{children}</p>
);

/**
 * A task's session, talked to from the Tasks list: the board's own chat view,
 * so replies, action items and approvals work the same. A closed session
 * opens again with the message you write.
 */
export function TaskConversation({
	pane,
	alive,
	onOpenOnBoard,
}: {
	pane: Pane;
	alive: boolean;
	/** For what only the session's terminal can answer. */
	onOpenOnBoard: () => void;
}) {
	const utils = electronTrpc.useUtils();
	const [resuming, setResuming] = useState(false);
	const workspaceId = useTabsStore(
		(s) => s.tabs.find((tab) => tab.id === pane.tabId)?.workspaceId,
	);
	const sessionId =
		usePaneMeta((s) => s.sessionIdByPane[pane.id]) ?? pane.claudeSessionId;
	const cwd = pane.cwd ?? pane.initialCwd ?? pane.odinCwd ?? undefined;
	if (pane.odinQueued)
		return <Waiting>It starts as soon as there is room.</Waiting>;
	if (!workspaceId || !sessionId) return <Waiting>Starting...</Waiting>;

	const resume = async (text: string) => {
		setResuming(true);
		try {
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
				.mutate({ paneId: pane.id, source: "tasks:resume" })
				.catch(() => {});
			await utils.client.terminal.createOrAttach.mutate({
				paneId: pane.id,
				tabId: pane.tabId,
				workspaceId,
				cwd,
				command,
				allowKilled: true,
			});
			useTabsStore.getState().setPaneStatus(pane.id, "working");
			await utils.terminal.listDaemonSessions.invalidate();
		} catch (error) {
			toast.error(error instanceof Error ? error.message : String(error));
		} finally {
			setResuming(false);
		}
	};

	return (
		<ChatView
			key={pane.id}
			paneId={pane.id}
			sessionId={sessionId}
			cwd={cwd}
			workspaceId={workspaceId}
			working={pane.status === "working"}
			noTerminal
			placeholder="Reply"
			{...(alive
				? {
						onShowTerminal: onOpenOnBoard,
						onStop: async () => {
							const sent = await interruptClaude(
								utils.client.terminal.write.mutate,
								utils.client.terminal.readScreen.query,
								pane.id,
							);
							useTabsStore
								.getState()
								.setPaneStatus(pane.id, sent ? "idle" : "review");
						},
					}
				: {
						onResumeWith: resuming
							? undefined
							: (text: string) => void resume(text),
						resuming,
					})}
		/>
	);
}
