import type { AllItem } from "../all/all-items";
import { MAX_CUSTOM_OPTIONS, useTaskMeta } from "../all/task-meta";
import {
	deleteProject,
	fileUnder,
	RESTORE_DAYS,
	recentlyDeleted,
	restoreProject,
} from "../projects/file-under";

/**
 * The raven's calls for the Projects page: list projects, make, rename and
 * delete one, and file rows from any feed under one, the way the page's
 * buttons and the right-click "Add to project" do (same toasts, same Undo).
 */
type Row = Pick<
	AllItem,
	"key" | "source" | "title" | "context" | "person" | "status"
> & { done: boolean };

const MAX_REPLY = 30_000;

/** The project named `name` (any case) or with id `name`. */
function projectFor(name = "") {
	const label = name.trim().replace(/\s+/g, " ").toLowerCase();
	return useTaskMeta
		.getState()
		.customProjects.find(
			(p) => p.id === name.trim() || p.label.toLowerCase() === label,
		);
}

/**
 * The rows `raw` names: comma or space separated keys as action=items and
 * action=projects list them (task:<id>, jira:<KEY>, pr:..., slack:...). A
 * task's id may be cut to its first characters, and a bare Jira key works.
 */
export function resolveKeys(
	raw: string,
	rows: readonly Row[],
): { keys: string[]; unknown: string[] } {
	const keys: string[] = [];
	const unknown: string[] = [];
	for (const part of raw.split(/[\s,]+/).filter(Boolean)) {
		const id = part.replace(/^task:/, "");
		const prefixed = rows.filter((row) => row.key.startsWith(`task:${id}`));
		const key =
			rows.find((row) => row.key === part)?.key ??
			rows.find(
				(row) => row.key === `task:${part}` || row.key === `jira:${part}`,
			)?.key ??
			(id.length >= 4 && prefixed.length === 1 ? prefixed[0].key : undefined);
		if (!key) unknown.push(part);
		else if (!keys.includes(key)) keys.push(key);
	}
	return { keys, unknown };
}

/** action=projects: every project with its counts and its tasks' keys. */
export function listProjects(rows: readonly Row[]): string {
	const { customProjects, projects } = useTaskMeta.getState();
	return JSON.stringify(
		customProjects.map((project) => {
			const tasks = rows
				.filter((row) => projects[row.key] === project.id)
				.map((row) => ({ key: row.key, title: row.title, done: row.done }));
			return {
				id: project.id,
				name: project.label,
				open: tasks.filter((task) => !task.done).length,
				done: tasks.filter((task) => task.done).length,
				tasks,
			};
		}),
	);
}

/** action=items: every open row on All tasks, from every feed, matching `q`. */
export function openItems(rows: readonly Row[], q?: string): string {
	const { customProjects, projects } = useTaskMeta.getState();
	const word = q?.trim().toLowerCase();
	const items = rows
		.filter((row) => !row.done)
		.map((row) => ({
			key: row.key,
			source: row.source,
			title: row.title,
			context: row.context ?? undefined,
			person: row.person ?? undefined,
			status: row.status ?? undefined,
			project: customProjects.find((p) => p.id === projects[row.key])?.label,
		}))
		.filter(
			(item) => !word || JSON.stringify(item).toLowerCase().includes(word),
		);
	const json = JSON.stringify(items);
	return json.length > MAX_REPLY
		? `${json.slice(0, MAX_REPLY)}\n... cut at ${MAX_REPLY} characters (${items.length} items) - narrow it with q=<word>.`
		: json;
}

const count = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;

/** Files `raw`'s rows under `id` (null takes them out) and says what it did. */
function file(raw: string, rows: readonly Row[], id: string | null) {
	const { keys, unknown } = resolveKeys(raw, rows);
	const filed: readonly string[] = keys.length ? fileUnder(keys, id) : [];
	const missed = unknown.length
		? ` Not found: ${unknown.join(", ")} - find their keys with action=items q=<word>.`
		: "";
	return { filed, missed };
}

/**
 * action=project op=create|rename|delete|restore|file|unfile. `name` is the project's
 * name or id, `to` the new name, `keys` the rows to file or take out.
 */
export function projectAction(
	args: Record<string, string>,
	rows: readonly Row[],
): string {
	const op = args.op?.trim();
	const name = args.name?.trim() ?? "";
	if (op === "create") {
		if (!name) return "Need name.";
		let project = projectFor(name);
		const existed = !!project;
		if (!project) {
			if (!useTaskMeta.getState().addCustomOption("project", name))
				return `No room for a new project (${MAX_CUSTOM_OPTIONS} at most). Delete one first.`;
			project = projectFor(name);
		}
		if (!project) return "Need name.";
		const made = existed
			? `Project "${project.label}" already exists`
			: `Made project "${project.label}"`;
		if (!args.keys) return `${made} (id ${project.id}).`;
		const { filed, missed } = file(args.keys, rows, project.id);
		return `${made}, filed ${count(filed.length)} under it: ${filed.join(", ")}.${missed}`;
	}
	if (op === "unfile") {
		if (!args.keys) return "Need keys.";
		const { filed, missed } = file(args.keys, rows, null);
		return `Took ${count(filed.length)} out of their project.${missed}`;
	}
	if (op === "restore") {
		const deleted = recentlyDeleted();
		const label = name.toLowerCase();
		const gone = deleted.find(
			(p) => p.id === name || p.label.toLowerCase() === label,
		);
		if (!gone)
			return deleted.length
				? `No deleted project "${name}". Deleted in the last ${RESTORE_DAYS} days: ${deleted.map((p) => `"${p.label}"`).join(", ")}.`
				: `No project was deleted in the last ${RESTORE_DAYS} days.`;
		const done = restoreProject(gone.deletedAt);
		return "error" in done
			? done.error
			: `Restored project "${done.label}" with the tasks it had that are in no other project now.`;
	}
	const project = projectFor(name);
	if (!project) return `No project "${name}" - list them with action=projects.`;
	if (op === "rename") {
		if (!args.to?.trim()) return "Need to=<new name>.";
		return useTaskMeta
			.getState()
			.renameCustomOption("project", project.id, args.to)
			? `Renamed "${project.label}" to "${projectFor(args.to)?.label}".`
			: "Not renamed: the name is empty, or another project has it.";
	}
	if (op === "delete") {
		deleteProject(project.id);
		return `Deleted project "${project.label}"; its tasks stay on the list, in no project. It waits ${RESTORE_DAYS} days under Recently deleted; op=restore brings it back.`;
	}
	if (op === "file") {
		if (!args.keys) return "Need keys.";
		const { filed, missed } = file(args.keys, rows, project.id);
		return `Filed ${count(filed.length)} under "${project.label}": ${filed.join(", ")}.${missed}`;
	}
	return "op must be create, rename, delete, restore, file or unfile.";
}
