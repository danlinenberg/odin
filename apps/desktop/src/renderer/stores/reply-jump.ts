import { toast } from "@odin/ui/sonner";
import { replyLink } from "renderer/routes/_authenticated/_odin/board/chat-links";
import { usePaneMeta } from "renderer/routes/_authenticated/_odin/hooks/usePaneMeta";
import { create } from "zustand";
import { useSessionView } from "./session-view";
import { useTabsStore } from "./tabs/store";

/**
 * A to-do saved from a chat reply jumps back to it: My notes sets the target,
 * and that session's chat scrolls to the reply (loading earlier turns until it
 * is there) and clears it.
 */
export const useReplyJump = create<{
	byPane: Record<string, string>;
	jump: (paneId: string, replyId: string) => void;
	clear: (paneId: string) => void;
}>()((set) => ({
	byPane: {},
	jump: (paneId, replyId) => {
		// The reply is in the chat, not the terminal.
		useSessionView.getState().setChat(true);
		set((s) => ({ byPane: { ...s.byPane, [paneId]: replyId } }));
	},
	clear: (paneId) =>
		set((s) => {
			const { [paneId]: _, ...rest } = s.byPane;
			return { byPane: rest };
		}),
}));

/** The pane showing a Claude conversation, if one is on the board. */
export function paneOfSession(sessionId: string): string | undefined {
	const { panes } = useTabsStore.getState();
	const { sessionIdByPane } = usePaneMeta.getState();
	return Object.keys(panes).find(
		(id) => (panes[id]?.claudeSessionId ?? sessionIdByPane[id]) === sessionId,
	);
}

/** Copies a link to one reply of a session (chat-links: replyLink), to paste in a prompt. */
export function copyReplyLink(paneId: string, replyId: string) {
	const sessionId =
		useTabsStore.getState().panes[paneId]?.claudeSessionId ??
		usePaneMeta.getState().sessionIdByPane[paneId];
	if (!sessionId)
		return void toast.error("This session has no conversation yet");
	void navigator.clipboard.writeText(replyLink(sessionId, replyId));
	toast(
		"Link to reply copied - paste it in a prompt, here or in another session",
	);
}
