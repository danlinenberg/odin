/**
 * What the raven is told behind the scenes with your next question: the
 * session or task on screen when you asked it. The renderer sets it right
 * before it types the question; the UserPromptSubmit hook (/gsd/brief) hands
 * it to Claude, so it never shows as a message in the chat. One slot: there
 * is one raven conversation, and each question replaces it.
 */
let current = { paneId: "", note: "" };

export function setCrowNote(paneId: string, note: string): void {
	current = { paneId, note };
}

export const crowNote = (paneId: string): string =>
	current.paneId === paneId ? current.note : "";
