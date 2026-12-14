import { beforeEach, expect, test } from "bun:test";
import { useTaskMeta } from "../all/task-meta";
import {
	listProjects,
	openItems,
	projectAction,
	resolveKeys,
} from "./crow-projects";

const row = (key: string, title: string, done = false) => ({
	key,
	source: "Tasks" as const,
	title,
	context: null,
	person: null,
	status: null,
	done,
});

const rows = [
	row("task:cdceb963-1111-4222-8333-444455556666", "Annual plan top-up"),
	row("task:6b9bfd5f-1111-4222-8333-444455556666", "Migrations guidelines"),
	row("pr:acme/app#7910", "acme/app#7910: last_updated_row for sync"),
	row("slack:C0123:1796717930.885119", "Can we add a column?"),
	row("jira:ACME-12", "Rename the users table"),
	row("task:aaaa0000-0000-4000-8000-000000000000", "Old work", true),
];

beforeEach(() =>
	useTaskMeta.setState({
		customProjects: [],
		projects: {},
		deletedProjects: [],
	}),
);

test("keys resolve by full key, a task id's start and a bare Jira key", () => {
	expect(
		resolveKeys(
			"cdceb963, pr:acme/app#7910 slack:C0123:1796717930.885119 ACME-12 nope",
			rows,
		),
	).toEqual({
		keys: [
			"task:cdceb963-1111-4222-8333-444455556666",
			"pr:acme/app#7910",
			"slack:C0123:1796717930.885119",
			"jira:ACME-12",
		],
		unknown: ["nope"],
	});
});

test("create files tasks and feed items; projects lists them with counts", () => {
	const reply = projectAction(
		{
			op: "create",
			name: "SQL schema changes",
			keys: "cdceb963,pr:acme/app#7910,slack:C0123:1796717930.885119,6b9bfd5f,aaaa0000",
		},
		rows,
	);
	expect(reply).toStartWith('Made project "SQL schema changes", filed 5 tasks');
	const [project] = JSON.parse(listProjects(rows));
	expect(project).toMatchObject({
		name: "SQL schema changes",
		open: 4,
		done: 1,
	});
	expect(project.tasks.map((t: { key: string }) => t.key)).toContain(
		"pr:acme/app#7910",
	);
	expect(
		projectAction({ op: "create", name: "sql SCHEMA changes" }, rows),
	).toStartWith('Project "SQL schema changes" already exists');
});

test("unfile, rename and delete act on the project by name or id", () => {
	projectAction({ op: "create", name: "Infra", keys: "ACME-12" }, rows);
	expect(projectAction({ op: "unfile", keys: "ACME-12" }, rows)).toStartWith(
		"Took 1 task out",
	);
	expect(JSON.parse(listProjects(rows))[0].open).toBe(0);
	expect(
		projectAction({ op: "rename", name: "infra", to: "Platform" }, rows),
	).toBe('Renamed "Infra" to "Platform".');
	expect(
		projectAction({ op: "file", name: "custom:infra", keys: "ACME-12" }, rows),
	).toStartWith('Filed 1 task under "Platform"');
	expect(projectAction({ op: "delete", name: "Platform" }, rows)).toStartWith(
		'Deleted project "Platform"',
	);
	expect(useTaskMeta.getState().customProjects).toEqual([]);
	expect(useTaskMeta.getState().projects).toEqual({});
	expect(
		projectAction({ op: "file", name: "Platform", keys: "x" }, rows),
	).toStartWith('No project "Platform"');
});

test("restore brings a deleted project back with its tasks, within 30 days", () => {
	projectAction({ op: "create", name: "Docs", keys: "ACME-12,6b9bfd5f" }, rows);
	projectAction({ op: "create", name: "Infra" }, rows);
	projectAction({ op: "delete", name: "Docs" }, rows);
	// Filed elsewhere since: it stays where it is now.
	projectAction({ op: "file", name: "Infra", keys: "ACME-12" }, rows);
	expect(projectAction({ op: "restore", name: "docs" }, rows)).toStartWith(
		'Restored project "Docs"',
	);
	const { customProjects, projects, deletedProjects } = useTaskMeta.getState();
	expect(customProjects.map((p) => p.label)).toEqual(["Docs", "Infra"]);
	expect(projects["jira:ACME-12"]).toBe("custom:infra");
	expect(projects["task:6b9bfd5f-1111-4222-8333-444455556666"]).toBe(
		"custom:docs",
	);
	expect(deletedProjects).toEqual([]);
	expect(projectAction({ op: "restore", name: "Docs" }, rows)).toBe(
		"No project was deleted in the last 30 days.",
	);
});

test("restore renames around a project made since with the same name", () => {
	projectAction({ op: "create", name: "Docs", keys: "ACME-12" }, rows);
	projectAction({ op: "delete", name: "Docs" }, rows);
	projectAction({ op: "create", name: "Docs" }, rows);
	projectAction({ op: "restore", name: "Docs" }, rows);
	const { customProjects, projects } = useTaskMeta.getState();
	expect(customProjects).toEqual([
		{ id: "custom:docs#2", label: "Docs (2)" },
		{ id: "custom:docs", label: "Docs" },
	]);
	expect(projects["jira:ACME-12"]).toBe("custom:docs#2");
});

test("a project deleted over 30 days ago can't be restored", () => {
	projectAction({ op: "create", name: "Old" }, rows);
	projectAction({ op: "create", name: "New" }, rows);
	projectAction({ op: "delete", name: "Old" }, rows);
	projectAction({ op: "delete", name: "New" }, rows);
	useTaskMeta.setState((s) => ({
		deletedProjects: s.deletedProjects.map((p) =>
			p.label === "Old" ? { ...p, deletedAt: Date.now() - 31 * 86_400_000 } : p,
		),
	}));
	expect(projectAction({ op: "restore", name: "Old" }, rows)).toBe(
		'No deleted project "Old". Deleted in the last 30 days: "New".',
	);
});

test("items lists only open rows from every feed, filtered by q", () => {
	const all = JSON.parse(openItems(rows));
	expect(all).toHaveLength(5);
	const found = JSON.parse(openItems(rows, "COLUMN"));
	expect(found.map((i: { key: string }) => i.key)).toEqual([
		"slack:C0123:1796717930.885119",
	]);
});
