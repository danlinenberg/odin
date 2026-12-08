import { toast } from "@odin/ui/sonner";
import { create } from "zustand";
import { useTaskMeta } from "../all/task-meta";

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
 * File the rows `keys` under the project `id`, or take them out of theirs
 * with null, and say so with an Undo that puts each row back where it was.
 */
export function fileUnder(keys: readonly string[], id: string | null): void {
	const { projects, customProjects, setProject } = useTaskMeta.getState();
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
}
