/**
 * The board's answer to a reply from the phone (main/lib/phone/router.ts):
 * a session Claude has exited resumes with the reply as its opening message,
 * as the desktop's chat box does; a running remote one gets it once Claude is
 * back on the host ("delivered"); a running one gets it typed in. The board
 * page sets the handler while it's mounted.
 */
export type PhoneReply = (
	paneId: string,
	text: string,
) => "resumed" | "delivered" | "live";

let handler: PhoneReply | null = null;

export const setPhoneReply = (next: PhoneReply | null) => {
	handler = next;
};

/** "live" when no board is mounted to resume it: then it's typed in. */
export const phoneReply = (paneId: string, text: string) =>
	handler?.(paneId, text) ?? "live";

/**
 * The phone's Start now on a session held back by the launch gate: the
 * drawer's ▶ Start now. Null when it started; else why it couldn't.
 */
export type PhoneStart = (paneId: string) => Promise<string | null>;

let starter: PhoneStart | null = null;

export const setPhoneStart = (next: PhoneStart | null) => {
	starter = next;
};

export const phoneStart = (paneId: string) =>
	starter?.(paneId) ?? Promise.resolve("Open the board on your Mac.");

/**
 * The phone's Move on a remote session: the card menu's Move to this
 * computer. Null when it moved; else why it didn't.
 */
export type PhoneMove = (paneId: string) => Promise<string | null>;

let mover: PhoneMove | null = null;

export const setPhoneMove = (next: PhoneMove | null) => {
	mover = next;
};

export const phoneMove = (paneId: string) =>
	mover?.(paneId) ?? Promise.resolve("Open the board on your Mac.");

/** Why the phone's Move can't move this pane here; null when it can. */
export function moveBlocker(
	pane: { odinRemote?: string; odinQueued?: unknown } | undefined,
): string | null {
	if (!pane) return "That session isn't on the board.";
	if (!pane.odinRemote) return "This session is already on your Mac.";
	if (pane.odinQueued) return "This session hasn't started yet.";
	return null;
}
