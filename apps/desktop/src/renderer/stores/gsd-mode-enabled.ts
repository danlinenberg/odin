import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useDangerMode } from "./danger-mode";

/**
 * EXPERIMENT: Away Mode. Off by default - no Away Mode switch under the reply
 * box and no Away Mode section in Settings > Sessions. Settings > Advanced >
 * Experimental turns it on. `global` (Settings > Sessions) puts every session
 * in Away Mode until you switch one off by hand. Renderer localStorage.
 */
export const useGsdModeEnabled = create<{
	enabled: boolean;
	global: boolean;
	setEnabled: (enabled: boolean) => void;
	setGlobal: (global: boolean) => void;
}>()(
	persist(
		(set) => ({
			enabled: false,
			global: false,
			setEnabled: (enabled) => {
				// Turned off: no session stays in Away Mode with no switch to end it.
				if (!enabled) useDangerMode.setState({ on: {}, off: {} });
				set(enabled ? { enabled } : { enabled, global: false });
			},
			setGlobal: (global) => {
				// Off again: every session goes back to off, as before it was on.
				if (!global) useDangerMode.setState({ on: {}, off: {} });
				set({ global });
			},
		}),
		{ name: "gsd-mode-enabled" },
	),
);
