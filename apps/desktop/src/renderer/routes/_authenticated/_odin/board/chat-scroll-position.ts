/**
 * Where you were reading in each session's chat, kept while the app runs: the
 * row at the top of the view and how far down it you were, as a share of its
 * height. A row keeps its id when replies land below it or earlier turns load
 * above it, and a share of its height still points at the same lines after
 * the chat got wider or narrower, where a scroll offset in pixels would not.
 */
export type ChatAnchor = { id: string; part: number; pixelsAbove?: number };
/** A row's edges, measured from the top of the scrolled content. */
export type ChatRow = { id: string; top: number; bottom: number };

const saved = new Map<string, ChatAnchor>();

export const savedChatScroll = (paneId: string) => saved.get(paneId) ?? null;

/** `null` for a chat left at its bottom: it opens there and follows again. */
export function saveChatScroll(paneId: string, anchor: ChatAnchor | null) {
	if (anchor) saved.set(paneId, anchor);
	else saved.delete(paneId);
}

/** The first row still in view at `scrollTop`, and how far down it that is. */
export function chatAnchorAt(
	rows: ChatRow[],
	scrollTop: number,
): ChatAnchor | null {
	const row = rows.find((row) => row.bottom > scrollTop) ?? rows.at(-1);
	if (!row) return null;
	if (scrollTop < row.top)
		return { id: row.id, part: 0, pixelsAbove: row.top - scrollTop };
	return {
		id: row.id,
		part: (scrollTop - row.top) / Math.max(1, row.bottom - row.top),
	};
}

/** The scrollTop that puts the anchor back, or `null` while its row is not in the list. */
export function chatAnchorTop(
	rows: ChatRow[],
	anchor: ChatAnchor,
): number | null {
	const row = rows.find((row) => row.id === anchor.id);
	if (!row) return null;
	const place = row.top + anchor.part * (row.bottom - row.top);
	return place - (anchor.pixelsAbove ?? 0);
}
