import { create } from "zustand";
import { persist } from "zustand/middleware";

/** When you said you'd get to a task, picked by hand on its page. */
export type SimpleWhen = "now" | "today" | "later";

export interface WhenPick {
	when: SimpleWhen;
	/** When it was picked, ms: a due date after it wins over "later". */
	at: number;
}

/** The most picks kept; the oldest drop first, so the store stays small. */
export const MAX_WHEN_PICKS = 500;

export function withPick(
	picks: Record<string, WhenPick>,
	key: string,
	pick: WhenPick | null,
): Record<string, WhenPick> {
	const { [key]: _, ...rest } = picks;
	if (!pick) return rest;
	return Object.fromEntries(
		[...Object.entries(rest), [key, pick] as const]
			.sort(([, a], [, b]) => a.at - b.at)
			.slice(-MAX_WHEN_PICKS),
	);
}

/**
 * Settings > Appearance > Simple mode: the same tasks and sessions behind a
 * calmer set of screens. Off by default, and nothing here is read while it is
 * off. Everything but `picks` and `asks` lives in the stores full Odin uses.
 */
export const useSimpleMode = create<{
	on: boolean;
	setOn: (on: boolean) => void;
	picks: Record<string, WhenPick>;
	setWhen: (key: string, when: SimpleWhen | null) => void;
	/** Questions sent to a teammate's agent from a task: conversation to task. */
	asks: Record<string, string>;
	noteAsk: (conversationId: string, taskKey: string) => void;
}>()(
	persist(
		(set) => ({
			on: false,
			setOn: (on) => set({ on }),
			picks: {},
			setWhen: (key, when) =>
				set((s) => ({
					picks: withPick(s.picks, key, when && { when, at: Date.now() }),
				})),
			asks: {},
			noteAsk: (conversationId, taskKey) =>
				set((s) => ({
					asks: Object.fromEntries(
						[...Object.entries(s.asks), [conversationId, taskKey]].slice(
							-MAX_WHEN_PICKS,
						),
					),
				})),
		}),
		{ name: "odin-simple-mode" },
	),
);
