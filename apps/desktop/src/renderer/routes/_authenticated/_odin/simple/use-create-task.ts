import { useSimpleMode } from "renderer/stores/simple-mode";
import { allItems } from "../all/all-items";
import type { TaskRows } from "../all/TaskTable";
import { useMyTasks, useOdinTasks } from "../hooks/useOdinTasks";
import { launchTask } from "./start-task";
import type { RowActions } from "./use-row-actions";

export type NewWhen = "now" | "tonight" | "later";

const NO_FEEDS: Parameters<typeof allItems>[0] = {
	tasks: [],
	slack: [],
	jira: [],
	pulls: [],
	notion: [],
};

/** Adds a task and starts it, or lines it up. Answers its row's key, while the start goes on. */
export function useCreateTask(tasks: TaskRows, actions: RowActions) {
	const { add } = useMyTasks();
	return (text: string, when: NewWhen): string | undefined => {
		const id = add(text);
		if (!id) return;
		const key = `task:${id}`;
		if (when === "tonight") actions.setTonight([{ key, tonight: false }], true);
		if (when === "later") useSimpleMode.getState().setWhen(key, "later");
		if (when === "now") {
			const task = useOdinTasks.getState().tasks.find((t) => t.id === id);
			const item = task && allItems({ ...NO_FEEDS, tasks: [task] })[0];
			if (item) void launchTask(item, tasks, { guidelines: "", images: [] });
		}
		return key;
	};
}
