import { expect, it } from "bun:test";
import { addableTasks } from "./AddTasksDialog";
import {
	childTaskKeys,
	groupTaskKeys,
	looseSessions,
	projectNote,
	projectRows,
	projectSections,
	sessionProject,
} from "./project-sections";

it("files open rows under their project and counts the finished ones", () => {
	const sections = projectSections(
		[
			{ id: "custom:billing", label: "Billing" },
			{ id: "custom:empty", label: "Empty" },
		],
		{ a: "custom:billing", b: "custom:billing", c: "custom:gone" },
		[{ key: "a" }, { key: "c" }, { key: "x" }],
		[
			{ key: "a", done: false },
			{ key: "b", done: true },
			{ key: "c", done: true },
		],
	);
	expect(sections).toEqual([
		{ id: "custom:billing", label: "Billing", items: [{ key: "a" }], done: 1 },
		{ id: "custom:empty", label: "Empty", items: [], done: 0 },
	]);
});

it("finds the tasks whose sessions are in a group", () => {
	const panes = {
		p1: { odinGroup: { name: "Billing" } },
		p2: { odinGroup: { name: "Other" } },
		p3: { odinGroup: { name: "Billing" } },
	};
	expect(
		groupTaskKeys(
			[
				{ id: "a", paneId: "p1" },
				{ id: "b", paneId: "p2" },
				{ id: "c", paneId: "gone", paneIds: ["p3"] },
				{ id: "d" },
			],
			panes,
			"Billing",
		),
	).toEqual(["task:a", "task:c"]);
});

it("the picker offers open tasks not in the project, narrowed by search", () => {
	const open = [
		{ key: "task:1", title: "Review cloud bill", source: "Tasks" },
		{ key: "jira:2", title: "Rightsize nodes", source: "Jira" },
		{ key: "pr:3", title: "Drop idle volumes", source: "GitHub" },
	];
	const projectOf = { "task:1": "custom:cost", "jira:2": "custom:other" };
	const keys = (search: string) =>
		addableTasks(open, projectOf, "custom:cost", search).map((t) => t.key);
	// In it already: left out. In another project: still offered, to move.
	expect(keys("")).toEqual(["jira:2", "pr:3"]);
	expect(keys(" NODES ")).toEqual(["jira:2"]);
	expect(keys("github")).toEqual(["pr:3"]);
	expect(keys("nothing")).toEqual([]);
	// A task with a session on the board: first, and found by the card's name.
	const onBoard = new Map([["pr:3", "Storage cleanup"]]);
	const board = (search: string) =>
		addableTasks(open, projectOf, "custom:cost", search, onBoard).map(
			(t) => t.key,
		);
	expect(board("")).toEqual(["pr:3", "jira:2"]);
	expect(board("cleanup")).toEqual(["pr:3"]);
});

it("a project can hold a row All leaves out, when a session works on it or it is filed", () => {
	const open = [{ key: "task:1", also: [{ key: "jira:1" }] }];
	const every = [
		{ key: "task:1", done: false },
		{ key: "jira:1", done: false },
		{ key: "slack:started", done: false },
		{ key: "pr:mine", done: false },
		{ key: "pr:filed", done: false },
		{ key: "slack:finished", done: true },
	];
	const rows = projectRows<{ key: string; also?: { key: string }[] }>(
		open,
		every,
		{ "pr:filed": "custom:a", "slack:finished": "custom:a" },
		(row) => row.key.startsWith("slack:") || row.key === "jira:1",
	);
	// jira:1 is folded into task:1 but has its own session, pr:mine has no
	// session, slack:finished is done.
	expect(rows.map((r) => r.key)).toEqual([
		"task:1",
		"jira:1",
		"slack:started",
		"pr:filed",
	]);
});

it("a folded copy with no session and no project stays in its row", () => {
	const rows = projectRows<{ key: string; also?: { key: string }[] }>(
		[{ key: "jira:1", also: [{ key: "task:1" }, { key: "task:2" }] }],
		[
			{ key: "jira:1", done: false },
			{ key: "task:1", done: false },
			{ key: "task:2", done: false },
		],
		{ "task:2": "custom:a" },
		() => false,
	);
	expect(rows.map((r) => r.key)).toEqual(["jira:1", "task:2"]);
});

it("lists a row once in the picker, even when the list holds it twice", () => {
	const open = [
		{ key: "meeting:1", title: "Weekly sync", source: "Calendar" },
		{ key: "meeting:1", title: "Weekly sync", source: "Calendar" },
	];
	expect(addableTasks(open, {}, "custom:cost", "")).toHaveLength(1);
});

it("finds the board sessions that were not started from a task", () => {
	const panes = [
		{ id: "from-task", type: "terminal", odinTaskTitle: "Fix login" },
		{ id: "loose", type: "terminal", odinTaskTitle: "Cut cloud cost" },
		{ id: "shell", type: "terminal" },
		{ id: "closed", type: "terminal", odinTaskTitle: "Old", completed: true },
		{ id: "browser", type: "webview" },
	];
	const rows = [{ paneIds: ["from-task"] }];
	expect(
		looseSessions(panes, rows, (pane, row) => row.paneIds.includes(pane.id)),
	).toEqual([
		{ id: "loose", type: "terminal", odinTaskTitle: "Cut cloud cost" },
	]);
});

it("tells a session its task's project, and how to file tasks under it", () => {
	expect(projectNote(undefined)).toBeNull();
	expect(projectNote("Cloud Cost")).toContain('project=Cloud Cost"');
});

it("a task's child tasks are the ones in the group its session leads", () => {
	const tasks = [
		{ id: "parent", paneId: "lead" },
		{ id: "child", paneId: "c1" },
		{ id: "grandchild", paneId: "old", paneIds: ["c2"] },
		{ id: "other", paneId: "o1" },
		{ id: "loose" },
	];
	const panes = {
		lead: { odinGroup: { name: "Review", leader: true } },
		c1: { odinGroup: { name: "Review" } },
		c2: { odinGroup: { name: "Review" } },
		o1: { odinGroup: { name: "Else", leader: true } },
	};
	expect(childTaskKeys(["task:parent"], tasks, panes)).toEqual([
		"task:child",
		"task:grandchild",
	]);
	// A member of the group leads nobody, and a picked child is not listed twice.
	expect(childTaskKeys(["task:child"], tasks, panes)).toEqual([]);
	expect(childTaskKeys(["task:parent", "task:child"], tasks, panes)).toEqual([
		"task:grandchild",
	]);
});

it("a session's project is the project of the task it works on", () => {
	const tasks = [{ id: "a", paneId: "p0", paneIds: ["p1"] }, { id: "b" }];
	const projectOf = { "task:a": "custom:billing" };
	expect(sessionProject("p1", tasks, projectOf)).toBe("custom:billing");
	expect(sessionProject("nope", tasks, projectOf)).toBeUndefined();
});
