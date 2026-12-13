import { expect, test } from "bun:test";
import { matching } from "./crow-state";

test("q keeps only the list items that mention it, case-insensitive", () => {
	const data = {
		rules: [
			{ id: "1", when: "touching Terraform", action: "plan first" },
			{ id: "2", when: "opening a PR", action: "run review" },
		],
		paused: false,
	};
	expect(matching(data, "terraform")).toEqual({
		rules: [data.rules[0]],
		paused: false,
	});
});

test("q filters lists nested in objects, as a profile's swept rows", () => {
	const data = {
		profiles: {
			me: {
				swept: [
					{ key: "jira:A-1", title: "SQL schema change" },
					{ key: "jira:A-2", title: "Fix the login" },
				],
				sweptAt: 5,
			},
		},
		sweeping: false,
	};
	expect(matching(data, "schema")).toEqual({
		profiles: { me: { swept: [data.profiles.me.swept[0]], sweptAt: 5 } },
		sweeping: false,
	});
});
