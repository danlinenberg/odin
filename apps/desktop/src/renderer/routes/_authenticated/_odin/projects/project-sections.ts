import type { MetaOption } from "../all/task-meta";

/** One project on the Projects page: its open tasks, and how many are finished. */
export interface ProjectSection<T> {
	id: string;
	label: string;
	items: T[];
	done: number;
}

/**
 * Every project, in the order you added them, with its open rows in the
 * list's own order and a count of its finished ones. A project with no tasks
 * still shows; a row filed under a project that was removed shows nowhere.
 */
export function projectSections<T extends { key: string }>(
	projects: readonly MetaOption[],
	projectOf: Record<string, string>,
	open: readonly T[],
	every: readonly { key: string; done: boolean }[],
): ProjectSection<T>[] {
	const sections = new Map(
		projects.map((p) => [p.id, { ...p, items: [] as T[], done: 0 }]),
	);
	for (const item of open) sections.get(projectOf[item.key])?.items.push(item);
	for (const row of every) {
		const section = row.done && sections.get(projectOf[row.key]);
		if (section) section.done++;
	}
	return [...sections.values()];
}

/**
 * The All-feed keys of the tasks whose sessions sit in session group `group`:
 * what "Make this group a project" files under the new project.
 */
export function groupTaskKeys(
	tasks: readonly { id: string; paneId?: string; paneIds?: string[] }[],
	panes: Record<string, { odinGroup?: { name: string } } | undefined>,
	group: string,
): string[] {
	return tasks
		.filter((task) =>
			[task.paneId, ...(task.paneIds ?? [])].some(
				(id) => id && panes[id]?.odinGroup?.name === group,
			),
		)
		.map((task) => `task:${task.id}`);
}

type TaskSessions = { id: string; paneId?: string; paneIds?: string[] };
const sessionsOf = (task: TaskSessions) =>
	[task.paneId, ...(task.paneIds ?? [])].filter((id) => id != null);

/**
 * The All-feed keys of the child tasks of the tasks `keys`: the ones whose
 * sessions sit in a group that a session of one of `keys` leads, so every
 * task that work started, however deep.
 * Not found: a task added without a session, and one started from a Slack or
 * Jira row, are not found; that takes a parent stored on the task itself.
 */
export function childTaskKeys(
	keys: readonly string[],
	tasks: readonly TaskSessions[],
	panes: Record<
		string,
		{ odinGroup?: { name: string; leader?: boolean } } | undefined
	>,
): string[] {
	const parents = new Set(keys);
	const led = new Set(
		tasks
			.filter((task) => parents.has(`task:${task.id}`))
			.flatMap(sessionsOf)
			.flatMap((id) => {
				const group = panes[id]?.odinGroup;
				return group?.leader ? [group.name] : [];
			}),
	);
	return [...led]
		.flatMap((group) => groupTaskKeys(tasks, panes, group))
		.filter((key, at, all) => !parents.has(key) && all.indexOf(key) === at);
}

/**
 * The project of the task session `paneId` works on: a task that session
 * adds is its child, and goes in the same project.
 */
export function sessionProject(
	paneId: string,
	tasks: readonly TaskSessions[],
	projectOf: Record<string, string>,
): string | undefined {
	const task = tasks.find((t) => sessionsOf(t).includes(paneId));
	return task && projectOf[`task:${task.id}`];
}

/**
 * The rows a project can hold: All's open rows, plus the rows All leaves out
 * that are still yours to file - one a session on the board is working on (a
 * started Slack thread, your own PR), or one already filed under a project.
 * A copy folded into an open row comes back as its own row on the same terms:
 * a task whose notes link a ticket folds under that ticket, yet its session
 * is its own work. Finished rows stay out.
 */
export function projectRows<T extends { key: string }>(
	open: readonly T[],
	every: readonly (T & { done: boolean })[],
	projectOf: Record<string, string>,
	onBoard: (row: T) => boolean,
): T[] {
	const seen = new Set(open.map((row) => row.key));
	return [
		...open,
		...every.filter(
			(row) =>
				!row.done &&
				!seen.has(row.key) &&
				(row.key in projectOf || onBoard(row)),
		),
	];
}

/**
 * The open sessions on the board that no row stands for: started on the board
 * itself, not from a task. A project can still take one: filing it makes its
 * task (see taskForSession). Only a pane Odin started a session in has
 * odinTaskTitle: a terminal you opened yourself has no card on the board.
 */
export function looseSessions<
	P extends { type: string; completed?: boolean; odinTaskTitle?: string },
	T,
>(
	panes: readonly P[],
	rows: readonly T[],
	worksOn: (pane: P, row: T) => boolean,
): P[] {
	return panes.filter(
		(pane) =>
			pane.type === "terminal" &&
			!!pane.odinTaskTitle &&
			!pane.completed &&
			!rows.some((row) => worksOn(pane, row)),
	);
}

/**
 * For a row filed under a project: tells its session so, and how to file the
 * tasks it adds for this work under the same project.
 */
export function projectNote(name: string | undefined): string | null {
	return name
		? `This task is part of my Odin project "${name}". File every Odin task you add for this work under it: add --data-urlencode "project=${name}" to the add call.`
		: null;
}
