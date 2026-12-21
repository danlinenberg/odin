import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useDangerMode } from "./danger-mode";

/**
 * Autopilot for every session: `global` (Settings > Running tasks) puts every
 * session in Autopilot until you switch one off by hand. Renderer localStorage.
 */
export const useGsdModeEnabled = create<{
	global: boolean;
	setGlobal: (global: boolean) => void;
}>()(
	persist(
		(set) => ({
			global: false,
			setGlobal: (global) => {
				// Off again: every session goes back to off, as before it was on.
				if (!global) useDangerMode.setState({ on: {}, off: {} });
				set({ global });
			},
		}),
		{ name: "gsd-mode-enabled" },
	),
);
