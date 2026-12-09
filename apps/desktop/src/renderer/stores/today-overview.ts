import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { WrittenTask } from "../routes/_authenticated/_odin/board/today";

/**
 * The board's Today view, opened from the Today icon in the view toggle. The
 * board can also switch to Today once a day, the first time it opens with
 * work on it (`enabled`, off by default; Settings → Running tasks). A
 * fixed-size singleton: one switch, the last day it was shown, when it was
 * last opened, and the last write-up (replaced by each new one).
 */
export const useTodayOverview = create<{
	/** Switch to Today by itself once a day. */
	enabled: boolean;
	/** Local `YYYY-MM-DD` it last opened by itself. */
	lastShown: string | null;
	/** When Today was last on screen (ms); 0 for never. */
	openedAt: number;
	/** Claude's last write-up, shown until the next one is back. */
	lines: { summary: string | null; tasks: WrittenTask[] } | null;
	setEnabled: (enabled: boolean) => void;
	markShown: (day: string) => void;
	markOpened: (at: number) => void;
	setLines: (lines: { summary: string | null; tasks: WrittenTask[] }) => void;
}>()(
	persist(
		(set) => ({
			enabled: false,
			lastShown: null,
			openedAt: 0,
			lines: null,
			setEnabled: (enabled) => set({ enabled }),
			markShown: (day) => set({ lastShown: day }),
			markOpened: (at) => set({ openedAt: at }),
			setLines: (lines) => set({ lines }),
		}),
		{
			name: "odin-today-overview",
			// Only these: older versions' chip and layout toggles, the removed
			// Cockpit switch and the old experiment switch drop out of the saved
			// value on its next write.
			partialize: ({ enabled, lastShown, openedAt, lines }) => ({
				enabled,
				lastShown,
				openedAt,
				lines,
			}),
		},
	),
);
