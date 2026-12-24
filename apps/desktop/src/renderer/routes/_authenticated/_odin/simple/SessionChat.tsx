import { toast } from "@odin/ui/sonner";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { claudeLaunch } from "renderer/stores/claude-command";
import { useSimpleMode } from "renderer/stores/simple-mode";
import { useTabsStore } from "renderer/stores/tabs/store";
import type { Pane } from "shared/tabs-types";
import { ChatView, interruptClaude } from "../board/ChatView";
import { usePaneMeta } from "../hooks/usePaneMeta";
import { usePendingFocus } from "../hooks/usePendingFocus";
import { Empty } from "./ui";

const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/**
 * The conversation with Odin on one task: the board's own chat view, so
 * replies, action items and approvals work the same. A closed session opens
 * again with the message you write.
 */
export function SessionChat({ pane, alive }: { pane: Pane; alive: boolean }) {
	const utils = electronTrpc.useUtils();
	const navigate = useNavigate();
	const [resuming, setResuming] = useState(false);
	const workspaceId = useTabsStore(
		(s) => s.tabs.find((tab) => tab.id === pane.tabId)?.workspaceId,
	);
	const sessionId =
		usePaneMeta((s) => s.sessionIdByPane[pane.id]) ?? pane.claudeSessionId;
	const cwd = pane.cwd ?? pane.initialCwd ?? pane.odinCwd ?? undefined;
	if (pane.odinQueued)
		return <Empty>Odin starts this as soon as there is room.</Empty>;
	if (!workspaceId || !sessionId) return <Empty>Odin is starting...</Empty>;

	/** Some questions can only be answered in the terminal, which full Odin has. */
	const openInFullOdin = () => {
		useSimpleMode.getState().setOn(false);
		usePendingFocus.getState().focus(pane.id);
		void navigate({ to: "/board" });
		toast("This part needs the full Odin", {
			action: {
				label: "Back to Simple mode",
				onClick: () => useSimpleMode.getState().setOn(true),
			},
		});
	};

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
			placeholder="Tell Odin something"
			{...(alive
				? {
						onShowTerminal: openInFullOdin,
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
