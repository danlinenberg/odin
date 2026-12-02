import { create } from "zustand";

/**
 * The sessions in Away Mode: their replies' `!` commands run without a
 * click. `off` is the sessions you switched off by hand, so Away Mode for
 * every session (Settings > Sessions) leaves them off. In memory only, so
 * both reset when Odin restarts.
 */
export const useDangerMode = create<{
	on: Record<string, true>;
	off: Record<string, true>;
	toggle: (paneId: string, on: boolean) => void;
	/** The session ended: off, but not by hand, so it goes on again when resumed. */
	end: (paneId: string) => void;
}>()((set) => ({
	end: (paneId) =>
		set((state) => {
			const { [paneId]: _, ...on } = state.on;
			return { on };
		}),
	on: {},
	off: {},
	toggle: (paneId, on) =>
		set((state) => {
			const { [paneId]: _, ...rest } = state.on;
			const { [paneId]: __, ...offRest } = state.off;
			return {
				on: on ? { ...rest, [paneId]: true } : rest,
				off: on ? offRest : { ...offRest, [paneId]: true },
			};
		}),
}));

/** Live sessions whose chat is on screen, counted: Away Mode runs in that view. */
export const useOpenChats = create<{
	count: Record<string, number>;
	open: (paneId: string, on: boolean) => void;
}>()((set) => ({
	count: {},
	open: (paneId, on) =>
		set((state) => {
			const { [paneId]: now = 0, ...rest } = state.count;
			const next = now + (on ? 1 : -1);
			return { count: next > 0 ? { ...rest, [paneId]: next } : rest };
		}),
}));
