import { expect, it } from "bun:test";
import { suggestedTasks } from "./suggested-tasks";

const row = (key: string, title: string, context: string | null = null) => ({
	key,
	title,
	context,
});

it("suggests rows that carry a word of the project's name, plural or not", () => {
	const found = suggestedTasks(
		"Billing exports",
		[],
		[
			row("a", "Export fails for large accounts"),
			row("b", "Rename the login button"),
			row("c", "Typo on the pricing page", "acme/billing"),
		],
	);
	expect(found.map((r) => r.key)).toEqual(["a", "c"]);
});

it("suggests rows that share a ticket or two words with the project's tasks", () => {
	const found = suggestedTasks(
		"Q3",
		[{ title: "ABC-12 invoice rounding in the checkout" }],
		[
			row("one", "Checkout is slow"),
			row("two", "Checkout shows the wrong invoice"),
			row("ticket", "Customer asks about ABC-12"),
			row("none", "Rename the login button"),
		],
	);
	expect(found.map((r) => r.key)).toEqual(["ticket", "two"]);
});

it("ignores a shared word most of the list has, and stops at the limit", () => {
	const noisy = Array.from({ length: 20 }, (_, i) =>
		row(`n${i}`, `Dashboard widget ${i}`),
	);
	expect(
		suggestedTasks("Q3", [{ title: "Dashboard widget crash" }], noisy),
	).toEqual([]);
	expect(suggestedTasks("Dashboard", [], noisy, 3)).toHaveLength(3);
});
