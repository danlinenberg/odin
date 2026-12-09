import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * The board's Today view, opened from the Today icon in the view toggle. The
 * board can also switch to Today once a day, the first time it opens with
 * work on it (`enabled`, off by default; Settings → Running tasks). A
 * fixed-size singleton: one switch and the last day it was shown.
 */
export const useTodayOverview = create<{
	/** Switch to Today by itself once a day. */
	enabled: boolean;
	/** Local `YYYY-MM-DD` it last opened by itself. */
	lastShown: string | null;
	setEnabled: (enabled: boolean) => void;
	markShown: (day: string) => void;
}>()(
	persist(
		(set) => ({
			enabled: false,
			lastShown: null,
			setEnabled: (enabled) => set({ enabled }),
			markShown: (day) => set({ lastShown: day }),
		}),
		{
			name: "odin-today-overview",
			// Only these two: older versions' chip and layout toggles, the removed
			// Cockpit switch and the old experiment switch drop out of the saved
			// value on its next write.
			partialize: ({ enabled, lastShown }) => ({
				enabled,
				lastShown,
			}),
		},
	),
);
