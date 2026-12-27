import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * Settings → Running tasks: whether a session stopped at the plan's limit uses
 * a free reset Claude offers. Renderer localStorage for the same reason as
 * idle-close: the board is the only reader.
 */
export const useLimitReset = create<{
	enabled: boolean;
	setEnabled: (enabled: boolean) => void;
}>()(
	persist(
		(set) => ({ enabled: true, setEnabled: (enabled) => set({ enabled }) }),
		{ name: "odin-limit-reset" },
	),
);
