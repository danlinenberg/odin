import {
	type FirstRunSeen,
	type GettingStartedProgress,
	seenFromGettingStarted,
} from "shared/first-run";
import { create } from "zustand";
import { persist } from "zustand/middleware";

/** The Get started card's store, converted once: its version 0 was a checklist. */
export const useFirstRunSeen = create<{
	profiles: Record<string, FirstRunSeen | undefined>;
	update: (profileId: string, patch: FirstRunSeen) => void;
}>()(
	persist(
		(set) => ({
			profiles: {},
			update: (profileId, patch) =>
				set((s) => ({
					profiles: {
						...s.profiles,
						[profileId]: { ...s.profiles[profileId], ...patch },
					},
				})),
		}),
		{
			name: "odin-getting-started",
			version: 1,
			migrate: (old) => {
				const { profiles = {} } = (old ?? {}) as {
					profiles?: Record<string, GettingStartedProgress>;
				};
				return {
					profiles: Object.fromEntries(
						Object.entries(profiles).map(([id, progress]) => [
							id,
							seenFromGettingStarted(progress),
						]),
					),
				};
			},
		},
	),
);

/** A new profile that has not passed the connect step: no session starts in it. */
export const isOnboarding = (profileId: string) =>
	useFirstRunSeen.getState().profiles[profileId]?.connected === false;

export const isPastConnect = (profileId: string) =>
	useFirstRunSeen.getState().profiles[profileId]?.connected === true;
