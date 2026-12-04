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
