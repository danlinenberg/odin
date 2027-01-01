import type { Attachment } from "renderer/routes/_authenticated/_odin/board/ChatView";
import { create } from "zustand";
import { persist } from "zustand/middleware";

const KEEP_SESSIONS = 50;
export const KEEP_PER_SESSION = 20;

export type StashedMessage = { id: string; text: string; files: Attachment[] };

type ByPane = Record<string, StashedMessage[]>;

function withPane(byPane: ByPane, paneId: string, stashes: StashedMessage[]) {
	const { [paneId]: _, ...rest } = byPane;
	return { byPane: stashes.length ? { ...rest, [paneId]: stashes } : rest };
}

export function textsOnly(byPane: ByPane): ByPane {
	return Object.fromEntries(
		Object.entries(byPane)
			.map(([paneId, stashes]): [string, StashedMessage[]] => [
				paneId,
				stashes
					.filter((stash) => stash.text)
					.slice(-KEEP_PER_SESSION)
					.map((stash) => ({ ...stash, files: [] })),
			])
			.filter(([, stashes]) => stashes.length > 0)
			.slice(-KEEP_SESSIONS),
	);
}

/**
 * Messages put aside in each session's reply box, the newest last. Bringing one
 * back or deleting it removes it. Storage keeps the newest 20 texts of the 50
 * sessions stashed in last.
 */
export const useChatStash = create<{
	byPane: ByPane;
	add: (paneId: string, stash: StashedMessage) => void;
	remove: (paneId: string, id: string) => void;
	dropFiles: (paneId: string, files: Attachment[]) => void;
}>()(
	persist(
		(set) => ({
			byPane: {},
			add: (paneId, stash) =>
				set(({ byPane }) =>
					withPane(byPane, paneId, [...(byPane[paneId] ?? []), stash]),
				),
			remove: (paneId, id) =>
				set(({ byPane }) =>
					withPane(
						byPane,
						paneId,
						(byPane[paneId] ?? []).filter((stash) => stash.id !== id),
					),
				),
			dropFiles: (paneId, files) =>
				set(({ byPane }) =>
					withPane(
						byPane,
						paneId,
						(byPane[paneId] ?? [])
							.map((stash) => ({
								...stash,
								files: stash.files.filter((file) => !files.includes(file)),
							}))
							.filter((stash) => stash.text || stash.files.length > 0),
					),
				),
		}),
		{
			name: "odin-chat-stash",
			partialize: ({ byPane }) => ({ byPane: textsOnly(byPane) }),
		},
	),
);
