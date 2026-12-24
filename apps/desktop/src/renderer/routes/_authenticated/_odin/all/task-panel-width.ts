/** The task side panel: how wide you dragged its left edge, per machine. */
export const TASK_PANEL_WIDTH_KEY = "odin:task-panel-width";
export const DEFAULT_TASK_PANEL_W = 380;
/** Narrower and the Status and Type selects stop sitting side by side. */
export const MIN_TASK_PANEL_W = 320;
/** At least this wide while the panel shows a conversation. */
export const MIN_CHAT_W = 600;
/** Room always left for the list beside the panel. */
export const MIN_LIST_W = 320;

/** A width the panel can take in a window this wide. */
export function clampTaskPanelWidth(
	width: number,
	windowWidth = Number.POSITIVE_INFINITY,
): number {
	if (!Number.isFinite(width)) return DEFAULT_TASK_PANEL_W;
	const max = Math.max(MIN_TASK_PANEL_W, windowWidth - MIN_LIST_W);
	return Math.round(Math.min(Math.max(width, MIN_TASK_PANEL_W), max));
}

export function loadTaskPanelWidth(storage: Storage): number {
	try {
		const saved = storage.getItem(TASK_PANEL_WIDTH_KEY);
		return saved === null
			? DEFAULT_TASK_PANEL_W
			: clampTaskPanelWidth(Number(saved));
	} catch {
		return DEFAULT_TASK_PANEL_W;
	}
}

export function saveTaskPanelWidth(storage: Storage, width: number): void {
	try {
		storage.setItem(TASK_PANEL_WIDTH_KEY, String(width));
	} catch {
		// Storage full or blocked: the width just doesn't stick.
	}
}
