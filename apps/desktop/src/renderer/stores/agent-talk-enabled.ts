import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * EXPERIMENT: Agent conversations. Off by default - no Agent conversations
 * rows in Settings > Personalization until Settings > Advanced > Experimental
 * turns it on. Renderer localStorage.
 */
export const useAgentTalkEnabled = create<{
	enabled: boolean;
	setEnabled: (enabled: boolean) => void;
}>()(
	persist(
		(set) => ({
			enabled: false,
			setEnabled: (enabled) => set({ enabled }),
		}),
		{ name: "agent-talk-enabled" },
	),
);
