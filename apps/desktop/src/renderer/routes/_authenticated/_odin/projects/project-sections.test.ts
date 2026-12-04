import { expect, it } from "bun:test";
import { groupTaskKeys, projectSections } from "./project-sections";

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
