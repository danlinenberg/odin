import { expect, test } from "bun:test";
import { talkTask } from "./logic";
import { overviewText, overviewTurn, parseOverview } from "./overview";

test("the overview has every session newest first, finished ones too, and no home folder", () => {
	const text = overviewText({
		panes: [
			{ id: "pane-1-a", odinTaskTitle: "Old one", completed: true },
			{
				id: "pane-2-b",
				odinTaskTitle: "Gallery V1",
				odinBrief: "Writes the\nupload page",
				odinCwd: "/Users/me/dev/gallery/.worktrees/v1",
				odinStatusAt: Date.UTC(2026, 0, 2),
			},
			{ id: "pane-3-c" },
		],
		projects: [{ name: "Launch", tasks: [{ title: "Copy", done: true }] }],
		tasks: [{ title: "Pick a name", repo: "/Users/me/dev/site" }],
	});
	expect(text).toContain(
		"- (open, last active 2026-01-02, folder gallery/.worktrees/v1) Gallery V1 Writes the upload page\n- (finished, ",
	);
	expect(text).toContain("- Launch\n  - [done] Copy");
	expect(text).toContain("- Pick a name (repo me/dev/site)");
	expect(text).not.toContain("/Users");
});

test("Claude's answer is read only when it has both parts", () => {
	expect(parseOverview('Sure: {"answer":" Yes, api ","open":""}')).toEqual({
		answer: "Yes, api",
		open: "",
	});
	expect(parseOverview('{"answer":"Yes"}')).toBeNull();
	expect(parseOverview("no idea")).toBeNull();
});

test("the turn says no session wrote it, and what is left for me", () => {
	const full = overviewTurn("Sam", { answer: "In api.", open: "" });
	expect(full).toContain("no session of theirs wrote this");
	expect(full).not.toContain("Still open");
	expect(
		overviewTurn("Sam", { answer: "In api.", open: "Agree to the split" }),
	).toContain("Still open: Agree to the split\n");
	expect(talkTask("c1", "Alex", "Which repo?", "In api.")).toContain(
		"answer only what is left, or correct it:\nIn api.",
	);
});
