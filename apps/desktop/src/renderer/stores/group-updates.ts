import { withOfferedUpdate } from "shared/session-group";
import { create } from "zustand";

/**
 * "Parent notes the others" on "Ask me first": the update a parent's finished
 * turn offers, by parent pane, with the members it can go to. Kept in memory
 * only: an offer is about the turn that just ended, not one from last week.
 */
export const useGroupUpdates = create<{
	offers: Record<string, string[]>;
	/** Offers the parent's latest turn to `members`, in place of an open offer; none clears it. */
	offer: (leaderPaneId: string, members: string[]) => void;
}>()((set) => ({
	offers: {},
	offer: (leaderPaneId, members) =>
		set((s) => ({
			offers: withOfferedUpdate(s.offers, leaderPaneId, members),
		})),
}));

type Sender = (leaderPaneId: string, members: string[]) => void;
let sender: Sender | null = null;

/** The board types the notes: it registers how while it is mounted. */
export const setGroupUpdateSender = (next: Sender | null) => {
	sender = next;
};

/** Sends the offered update to the picked members and closes the offer. */
export function sendGroupUpdate(leaderPaneId: string, members: string[]) {
	sender?.(leaderPaneId, members);
	useGroupUpdates.getState().offer(leaderPaneId, []);
}

type SessionSender = (
	fromPaneId: string,
	toPaneId: string,
	text: string,
) => void;
let sessionSender: SessionSender | null = null;

/** The board types one session's on-demand message into another, like a member's end-of-turn note. */
export const setSessionMessageSender = (next: SessionSender | null) => {
	sessionSender = next;
};

let awaySender: SessionSender | null = null;

/** Who sends it while no board is mounted (hooks/session-messages.ts). */
export const setAwayMessageSender = (next: SessionSender | null) => {
	awaySender = next;
};

/** Sends a session's message to another; false when nothing is there to type it. */
export function sendToSession(
	fromPaneId: string,
	toPaneId: string,
	text: string,
): boolean {
	const send = sessionSender ?? awaySender;
	send?.(fromPaneId, toPaneId, text);
	return !!send;
}
