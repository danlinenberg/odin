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

beforeEach(() => useTaskMeta.setState({ customProjects: [], projects: {} }));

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

test("items lists only open rows from every feed, filtered by q", () => {
	const all = JSON.parse(openItems(rows));
	expect(all).toHaveLength(5);
	const found = JSON.parse(openItems(rows, "COLUMN"));
	expect(found.map((i: { key: string }) => i.key)).toEqual([
		"slack:C0123:1796717930.885119",
	]);
});
