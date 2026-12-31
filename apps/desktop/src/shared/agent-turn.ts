/** One agent turn in a line: what it said, and what it asks the other side. */
export type TurnSummary = { said: string; asks?: string };

/** A turn too long to take in at a glance: it shows as its summary until opened. */
export const isLongTurn = (text: string): boolean =>
	text.trim().length > 200 || text.trim().split("\n").length > 2;
