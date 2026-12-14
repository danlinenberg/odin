import { toast } from "@odin/ui/sonner";
import { useTabsStore } from "renderer/stores/tabs/store";
import { profileOf } from "shared/odin-profile";
import { create } from "zustand";
import {
	type DeletedProject,
	MAX_CUSTOM_OPTIONS,
	useTaskMeta,
} from "../all/task-meta";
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

/** How long a deleted project waits under Recently deleted for Restore. */
export const RESTORE_DAYS = 30;
const DAY = 86_400_000;

/** The deleted projects Restore can still bring back, newest first. */
export function recentlyDeleted(
	deleted: readonly DeletedProject[] = useTaskMeta.getState().deletedProjects,
	now = Date.now(),
): DeletedProject[] {
	return deleted
		.filter((p) => now - p.deletedAt < RESTORE_DAYS * DAY)
		.sort((a, b) => b.deletedAt - a.deletedAt);
}

/** Whole days left before `project` can no longer be restored. */
export const daysLeft = (project: DeletedProject, now = Date.now()) =>
	Math.max(1, Math.ceil((project.deletedAt + RESTORE_DAYS * DAY - now) / DAY));

/**
 * Delete the project `id`: its tasks stay on the list, in no project. It waits
 * under Recently deleted for 30 days, and Restore (or the toast's Undo) brings
 * it back with every task it had.
 */
export function deleteProject(id: string): string | undefined {
	const { customProjects, projects, deletedProjects } = useTaskMeta.getState();
	const index = customProjects.findIndex((p) => p.id === id);
	if (index < 0) return undefined;
	const { label } = customProjects[index];
	const gone: DeletedProject = {
		id,
		label,
		index,
		keys: Object.keys(projects).filter((key) => projects[key] === id),
		deletedAt: Date.now(),
	};
	useTaskMeta.getState().removeCustomOption("project", id);
	useTaskMeta.setState({
		deletedProjects: [gone, ...recentlyDeleted(deletedProjects)].slice(
			0,
			MAX_CUSTOM_OPTIONS,
		),
	});
	toast.success(`Deleted project "${label}"`, {
		description: `Its tasks stay on your list. Restore it from Projects for ${RESTORE_DAYS} days`,
		action: { label: "Undo", onClick: () => restoreProject(gone.deletedAt) },
	});
	return label;
}

/**
 * Bring back the project deleted at `deletedAt`, in its old place, with the
 * rows it had that are in no other project now. Returns its name, or why not.
 */
export function restoreProject(
	deletedAt: number,
): { label: string } | { error: string } {
	const { customProjects, projects, deletedProjects } = useTaskMeta.getState();
	const gone = recentlyDeleted(deletedProjects).find(
		(p) => p.deletedAt === deletedAt,
	);
	if (!gone)
		return {
			error: `Not in Recently deleted: projects are kept ${RESTORE_DAYS} days.`,
		};
	if (customProjects.length >= MAX_CUSTOM_OPTIONS)
		return {
			error: `No room for another project (${MAX_CUSTOM_OPTIONS} at most). Delete one first.`,
		};
	// A project made since may have its name, or its id.
	const taken = (label: string) =>
		customProjects.some((p) => p.label.toLowerCase() === label.toLowerCase());
	let label = gone.label;
	for (let n = 2; taken(label); n++) label = `${gone.label} (${n})`;
	let id = gone.id;
	for (let n = 2; customProjects.some((p) => p.id === id); n++)
		id = `${gone.id}#${n}`;
	const filed = { ...projects };
	let back = 0;
	for (const key of gone.keys)
		if (!filed[key]) {
			filed[key] = id;
			back++;
		}
	const list = [...customProjects];
	list.splice(Math.min(gone.index, list.length), 0, { id, label });
	useTaskMeta.setState({
		customProjects: list,
		projects: filed,
		deletedProjects: deletedProjects.filter((p) => p.deletedAt !== deletedAt),
	});
	toast.success(`Restored project "${label}"`, {
		description: `${tasks(back)} back in it`,
	});
	return { label };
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
