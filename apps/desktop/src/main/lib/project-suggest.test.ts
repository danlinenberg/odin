import { expect, test } from "bun:test";
import { relatedTasks } from "./project-suggest";

const items = [
	{ key: "a", title: "Rename the login button", context: null },
	{ key: "b", title: "Vendor contract renewal", context: "acme/infra" },
];

test("relatedTasks shows the model the project and returns the keys it picked", async () => {
	let prompt = "";
	const keys = await relatedTasks(
		{ name: "Cloud Cost", inProject: ["Monthly bill review"], items },
		async (text) => {
			prompt = text;
			return 'Here:\n{"order": [2, 7]}';
		},
	);
	expect(keys).toEqual(["b"]);
	expect(prompt).toContain('"Cloud Cost"');
	expect(prompt).toContain("- Monthly bill review");
	expect(prompt).toContain("2 | acme/infra | Vendor contract renewal");
});

test("relatedTasks asks nothing when there is nothing to pick from", async () => {
	const never = async () => {
		throw new Error("called");
	};
	expect(
		await relatedTasks({ name: "Q3", inProject: [], items: [] }, never),
	).toEqual([]);
});

test("relatedTasks puts the project's rule in front of the model", async () => {
	let prompt = "";
	await relatedTasks(
		{ name: "Q3", rule: "  every billing ticket  ", inProject: [], items },
		async (text) => {
			prompt = text;
			return '{"order": []}';
		},
	);
	expect(prompt).toContain("in my words");
	expect(prompt).toContain("\nevery billing ticket\n");
});
