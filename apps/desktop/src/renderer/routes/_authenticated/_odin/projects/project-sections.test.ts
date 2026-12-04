import { expect, it } from "bun:test";
import { projectSections } from "./project-sections";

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
