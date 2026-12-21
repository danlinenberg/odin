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

type ParentSender = (
	memberPaneId: string,
	parentPaneId: string,
	text: string,
) => void;
let parentSender: ParentSender | null = null;

/** The board types a member's on-demand message into its parent, like its end-of-turn note. */
export const setParentMessageSender = (next: ParentSender | null) => {
	parentSender = next;
};

/** Sends a member's message to its parent; false when the board isn't there to type it. */
export function sendToParent(
	memberPaneId: string,
	parentPaneId: string,
	text: string,
): boolean {
	parentSender?.(memberPaneId, parentPaneId, text);
	return !!parentSender;
}
