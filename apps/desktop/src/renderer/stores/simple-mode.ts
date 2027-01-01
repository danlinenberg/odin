import { DEFAULT_PROFILE_ID } from "shared/odin-profile";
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
 * calmer set of screens. Each profile has its own answer: a new one starts in
 * it, one already in use does not (useSimpleShell). Everything but `picks`, `stars`, `asks`, `declined` and `foldedFamilies` lives in the stores full Odin uses.
 */
export const useSimpleMode = create<{
	/** The active profile's answer. */
	on: boolean;
	setOn: (on: boolean) => void;
	/** The active profile, as `enter` last heard it. */
	profile: string;
	/** Profiles that have used Simple mode: whether it is on. One entry each. */
	profiles: Record<string, boolean>;
	/** A profile came on screen. A new one starts in Simple mode, for good. */
	enter: (profile: string, isNew: boolean) => void;
	picks: Record<string, WhenPick>;
	setWhen: (key: string, when: SimpleWhen | null) => void;
	/** Tasks you starred. A session's own star (`odinStarred`) wins over it. */
	stars: string[];
	star: (key: string, starred: boolean) => void;
	/** Questions sent to a teammate's agent from a task: conversation to task. */
	asks: Record<string, string>;
	noteAsk: (conversationId: string, taskKey: string) => void;
	/** Tasks you said "Not now" to when Odin offered to do them alone. */
	declined: string[];
	decline: (keys: string[]) => void;
	/** Names of the session groups whose children are folded under their parent. */
	foldedFamilies: string[];
	foldFamily: (name: string, folded: boolean) => void;
}>()(
	persist(
		(set) => ({
			on: false,
			setOn: (on) =>
				set((s) => ({ on, profiles: { ...s.profiles, [s.profile]: on } })),
			profile: DEFAULT_PROFILE_ID,
			profiles: {},
			enter: (profile, isNew) =>
				set((s) => {
					const profiles =
						isNew && !(profile in s.profiles)
							? { ...s.profiles, [profile]: true }
							: s.profiles;
					return { profile, profiles, on: profiles[profile] ?? false };
				}),
			picks: {},
			setWhen: (key, when) =>
				set((s) => ({
					picks: withPick(s.picks, key, when && { when, at: Date.now() }),
				})),
			stars: [],
			star: (key, starred) =>
				set((s) => {
					const rest = s.stars.filter((k) => k !== key);
					return {
						stars: starred ? [...rest, key].slice(-MAX_WHEN_PICKS) : rest,
					};
				}),
			declined: [],
			decline: (keys) =>
				set((s) => ({
					declined: [...s.declined, ...keys].slice(-MAX_WHEN_PICKS),
				})),
			foldedFamilies: [],
			foldFamily: (name, folded) =>
				set((s) => {
					const rest = s.foldedFamilies.filter((n) => n !== name);
					return {
						foldedFamilies: folded
							? [...rest, name].slice(-MAX_WHEN_PICKS)
							: rest,
					};
				}),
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
