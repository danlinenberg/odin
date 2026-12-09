import { useMemo } from "react";
import { useTabsStore } from "renderer/stores/tabs/store";
import { type AllItem, livePanesOn } from "../all/all-items";
import { useTaskMeta } from "../all/task-meta";
import { useAllItems, useSearchableItems } from "../all/use-all-items";
import { projectRows } from "./project-sections";

/**
 * What the Projects pages list and pick from. `open` is All's open rows plus
 * the ones All leaves out that a session on the board is working on, or that
 * are already filed under a project; `onBoard` maps each row with a live
 * session to that session's name, which is what its card shows on the board;
 * `every` is every row, for the done counts.
 */
export function useProjectItems() {
	const all = useAllItems();
	const every = useSearchableItems();
	const projectOf = useTaskMeta((s) => s.projects);
	const panes = useTabsStore((s) => s.panes);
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
		return { open, every, onBoard };
	}, [all, every, projectOf, panes]);
}
