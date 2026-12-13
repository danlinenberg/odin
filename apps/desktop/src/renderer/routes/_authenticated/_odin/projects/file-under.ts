import { toast } from "@odin/ui/sonner";
import { useTabsStore } from "renderer/stores/tabs/store";
import { profileOf } from "shared/odin-profile";
import { create } from "zustand";
import { useTaskMeta } from "../all/task-meta";
import { useOdinTasks } from "../hooks/useOdinTasks";
import { childTaskKeys } from "./project-sections";

/**
 * The New project dialog, mounted once in the shell. `keys` are the rows the
 * new project starts with: none from the Projects page's button, the row (or
 * every ticked row, or a session's task) from a right-click menu.
 */
export const useNewProject = create<{
	keys: string[] | null;
	open: (keys?: string[]) => void;
	close: () => void;
}>((set) => ({
	keys: null,
	open: (keys = []) => set({ keys }),
	close: () => set({ keys: null }),
}));

const tasks = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;

/**
 * File the rows `rows` under the project `id`, with their child tasks (the
 * ones their sessions started), or take them out of theirs with null, and say so with an Undo that puts each row back where it was.
 * Returns every key it filed, child tasks included.
 */
export function fileUnder(
	rows: readonly string[],
	id: string | null,
): readonly string[] {
	const { projects, customProjects, setProject } = useTaskMeta.getState();
	// A task brings its child tasks along, unless they have a project already.
	const keys = id
		? [
				...rows,
				...childTaskKeys(
					rows,
					useOdinTasks.getState().tasks,
					useTabsStore.getState().panes,
				).filter((key) => !(key in projects)),
			]
		: rows;
	const before = keys.map((key) => [key, projects[key] ?? null] as const);
	for (const key of keys) setProject(key, id);
	const name = customProjects.find((p) => p.id === id)?.label;
	toast.success(
		name
			? `${tasks(keys.length)} filed under "${name}"`
			: `${tasks(keys.length)} taken out of the project`,
		{
			action: {
				label: "Undo",
				onClick: () => {
					for (const [key, was] of before) setProject(key, was);
				},
			},
		},
	);
	return keys;
}

/**
 * Delete the project `id`: its tasks stay on the list, in no project, and the
 * toast's Undo brings the project back with every task it had.
 */
export function deleteProject(id: string): string | undefined {
	const { customProjects, projects: filed } = useTaskMeta.getState();
	const label = customProjects.find((p) => p.id === id)?.label;
	if (!label) return undefined;
	useTaskMeta.getState().removeCustomOption("project", id);
	toast.success(`Deleted project "${label}"`, {
		description: "Its tasks stay on your list",
		action: {
			label: "Undo",
			onClick: () => useTaskMeta.setState({ customProjects, projects: filed }),
		},
	});
	return label;
}

/** The name a session's card shows on the board. */
export const sessionTitle = (pane: {
	odinTaskTitle?: string;
	userTitle?: string;
	name?: string;
}): string => pane.odinTaskTitle ?? pane.userTitle ?? pane.name ?? "";

/**
 * A session started on the board has no task to file. This writes one named
 * after its card, on the session's own profile, linked to the session like a
 * task it was started from, and returns the new row's key. Undefined when the
 * card has no name to give it.
 */
export function taskForSession(pane: {
	id: string;
	odinTaskTitle?: string;
	userTitle?: string;
	name?: string;
	odinProfile?: string;
}): string | undefined {
	// A leading "!" or "/" would read as a priority or a skill, not as the name.
	const title = sessionTitle(pane).replace(/^[!/\s]+/, "");
	const { add, setPane } = useOdinTasks.getState();
	const id = add(title, profileOf(pane.odinProfile));
	if (!id) return undefined;
	setPane(id, pane.id);
	return `task:${id}`;
}
