import { expect, test } from "bun:test";
import { unjudged } from "./project-rules";

test("unjudged skips rows already in a project and rows the rule already read", () => {
	const open = [{ key: "a" }, { key: "b" }, { key: "c" }];
	expect(
		unjudged("p1", open, { a: "p2" }, new Set(["p1 b", "p2 c"])).map(
			(row) => row.key,
		),
	).toEqual(["c"]);
});
