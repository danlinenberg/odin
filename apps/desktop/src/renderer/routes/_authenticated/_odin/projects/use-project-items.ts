import { useMemo } from "react";
import { useTabsStore } from "renderer/stores/tabs/store";
import { profileOf } from "shared/odin-profile";
import { type AllItem, livePanesOn, paneWorksOn } from "../all/all-items";
import { useTaskMeta } from "../all/task-meta";
import { useAllItems, useSearchableItems } from "../all/use-all-items";
import { useOdinProfile } from "../hooks/useOdinProfile";
import { looseSessions, projectRows } from "./project-sections";

/**
 * What the Projects pages list and pick from. `open` is All's open rows plus
 * the ones All leaves out that a session on the board is working on, or that
 * are already filed under a project; `onBoard` maps each row with a live
 * session to that session's name, which is what its card shows on the board;
 * `every` is every row, for the done counts; `sessions` are this profile's
 * open sessions on the board that were not started from a task, so no row
 * stands for them yet.
 */
export function useProjectItems() {
	const all = useAllItems();
	const every = useSearchableItems();
	const projectOf = useTaskMeta((s) => s.projects);
	const panes = useTabsStore((s) => s.panes);
	const { activeId } = useOdinProfile();
	return useMemo(() => {
		const list = Object.values(panes);
		const session = (row: AllItem) => livePanesOn(list, row)[0];
		const open = projectRows<AllItem>(
			all,
			every,
			projectOf,
			(row) => session(row) != null,
		);
		const onBoard = new Map<string, string>();
		for (const row of open) {
			const pane = session(row);
			if (pane)
				onBoard.set(
					row.key,
					pane.odinTaskTitle ?? pane.userTitle ?? pane.name ?? "",
				);
		}
		const sessions = looseSessions(
			list.filter((pane) => profileOf(pane.odinProfile) === activeId),
			every,
			paneWorksOn,
		);
		return { open, every, onBoard, sessions };
	}, [all, every, projectOf, panes, activeId]);
}
