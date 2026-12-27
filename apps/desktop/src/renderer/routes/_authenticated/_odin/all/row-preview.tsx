import { useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { create } from "zustand";
import type { AllItem } from "./all-items";
import { TaskSidePanel } from "./TaskSidePanel";
import { useTaskRows } from "./TaskTable";

/**
 * The row a feed tab (Email, Slack, Jira, a project...) or the board's Next in
 * line shows beside its list. A title click opens it here rather than jumping to All, which lost
 * the row you were looking at.
 */
export const useRowPreview = create<{
	item: AllItem | null;
	toggle: (item: AllItem) => void;
	close: () => void;
}>((set, get) => ({
	item: null,
	toggle: (item) => set({ item: get().item?.key === item.key ? null : item }),
	close: () => set({ item: null }),
}));

/** The open row's side panel, beside whatever page is on screen. */
export function RowPreview() {
	const item = useRowPreview((s) => s.item);
	const close = useRowPreview((s) => s.close);
	const path = useRouterState({ select: (s) => s.location.pathname });
	// Leaving the tab closes it: the row belongs to the list you left.
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs on path change only
	useEffect(() => close(), [path, close]);
	const { goToPane } = useTaskRows();
	return item ? (
		<TaskSidePanel
			key={item.key}
			item={item}
			onGoTo={goToPane}
			onClose={close}
			onBoard={path === "/board"}
		/>
	) : null;
}
