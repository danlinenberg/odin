import { expect, test } from "bun:test";
import { talkTask } from "./logic";
import { excerpt, overviewText, overviewTurn, parseOverview } from "./overview";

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

test("a past session gives what it said on the question, before the lists", () => {
	const text = excerpt(
		[
			{ role: "user", text: "Fix the login page" },
			{ role: "user", text: "Which model scores the frames?" },
			{ role: "assistant", text: `${"x".repeat(5000)} The model runs on MPS` },
			...Array.from({ length: 20 }, () => ({
				role: "assistant",
				text: `frames ${"y".repeat(3000)}`,
			})),
		],
		["model", "frames", "mps"],
	);
	expect(text).toStartWith("[user] Which model scores the frames?\n\n");
	expect(text).toContain("The model runs on MPS");
	expect(text).not.toContain("login");
	expect(text.length).toBeLessThan(8_100);
	const overview = overviewText({
		panes: [],
		projects: [],
		tasks: [],
		past: [{ title: "Frame scores", at: Date.UTC(2026, 0, 2), text }],
	});
	expect(overview).toStartWith(
		'From the session "Frame scores" (last active 2026-01-02)',
	);
	expect(overview.indexOf("MPS")).toBeLessThan(overview.indexOf("Sessions:"));
});
