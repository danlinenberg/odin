import { GSD_ALLOW_ALL, type GsdAllow } from "shared/gsd-policy";
import { create } from "zustand";
import { persist } from "zustand/middleware";

type GsdLimitsState = GsdAllow & {
	set: (kind: keyof GsdAllow, on: boolean) => void;
};

/**
 * Settings → Running tasks → Autopilot: what Autopilot may do by itself. All off by
 * default. Renderer localStorage: three booleans, a fixed-size singleton, and
 * the chat that runs Autopilot is the only reader.
 */
export const useGsdLimits = create<GsdLimitsState>()(
	persist(
		(set) => ({
			merge: false,
			destructive: false,
			sensitive: false,
			set: (kind, on) => set({ [kind]: on }),
		}),
		{ name: "odin-gsd-limits", version: 1 },
	),
);

/**
 * Sessions where you lifted Autopilot's limits from their action items: they
 * may merge, delete and touch credentials too. In memory only, so it ends when
 * Odin restarts, and never carries over to another session.
 */
export const useGsdSessionAllow = create<{
	panes: Record<string, true>;
	toggle: (paneId: string) => void;
}>()((set) => ({
	panes: {},
	toggle: (paneId) =>
		set((state) => {
			const { [paneId]: was, ...rest } = state.panes;
			return { panes: was ? rest : { ...rest, [paneId]: true } };
		}),
}));

/** The limits as they are now for a session, for code outside a component. */
export function gsdAllow(paneId?: string): GsdAllow {
	if (paneId && useGsdSessionAllow.getState().panes[paneId])
		return GSD_ALLOW_ALL;
	const { merge, destructive, sensitive } = useGsdLimits.getState();
	return { merge, destructive, sensitive };
}
