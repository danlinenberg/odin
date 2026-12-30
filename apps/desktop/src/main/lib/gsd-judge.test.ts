import { expect, test } from "bun:test";
import { GSD_ALLOW_NOTHING } from "shared/gsd-policy";
import {
	gsdJudgePrompt,
	gsdTalkJudgePrompt,
	parseGsdVerdict,
} from "./gsd-judge";

test("the reviewer's holds are read by command number", () => {
	expect(
		parseGsdVerdict(
			'Here: {"hold": [{"n": 2, "why": "deploys to production"}]}',
			3,
		),
	).toEqual({ 1: "deploys to production" });
	expect(parseGsdVerdict('{"hold": []}', 3)).toEqual({});
});

test("an answer that can't be read is no verdict, not a pass", () => {
	expect(parseGsdVerdict("all good", 2)).toBeNull();
	expect(parseGsdVerdict('{"ok": true}', 2)).toBeNull();
	expect(parseGsdVerdict('{"hold": [{"n": 7}]}', 2)).toBeNull();
});

test("the command reviewer is told a read always runs, and gets my own approvals", () => {
	const prompt = gsdJudgePrompt(
		["local python3 read_mail.py"],
		GSD_ALLOW_NOTHING,
		"",
		["Approved - go ahead with action item 1: send the draft"],
	);
	expect(prompt).toContain("only READS always runs");
	expect(prompt).toContain("mail read over IMAP");
	expect(prompt).toContain("- Approved - go ahead with action item 1");
	expect(prompt).toContain("An action I asked for myself runs");
	expect(gsdJudgePrompt(["ls"], GSD_ALLOW_NOTHING, "")).toContain("(none)");
});

test("the reviewer is told the settings as they are", () => {
	const off = gsdJudgePrompt(["gh pr merge 12"], GSD_ALLOW_NOTHING, "Done.");
	expect(off).toContain("default branch: NOT ALLOWED");
	expect(off).toContain("=== 1 ===\ngh pr merge 12");
	const on = gsdJudgePrompt(
		["gh pr merge 12"],
		{ ...GSD_ALLOW_NOTHING, merge: true },
		"Done.",
	);
	expect(on).toContain("default branch: ALLOWED");
});

test("a command my limits hold runs only when the reviewer says I asked for it", () => {
	const held = ["it merges", null];
	expect(parseGsdVerdict('{"hold": [], "asked": [1]}', 2, held)).toEqual({});
	expect(parseGsdVerdict('{"hold": [], "asked": []}', 2, held)).toEqual({
		0: "it merges",
	});
	// An answer that forgot "asked" is not a yes, and a hold still wins.
	expect(parseGsdVerdict('{"hold": []}', 2, held)).toEqual({ 0: "it merges" });
	expect(
		parseGsdVerdict(
			'{"hold": [{"n": 1, "why": "other PR"}], "asked": [1]}',
			2,
			held,
		),
	).toEqual({ 0: "other PR" });
	expect(
		gsdJudgePrompt(["gh pr merge 12"], GSD_ALLOW_NOTHING, "", [], held),
	).toContain("- Command 1: it merges.");
});

test("the conversation reviewer sees what I typed in the session, apart from the thread", () => {
	const thread = [{ who: "Alex's agent", text: "Is it applied?" }];
	const typed = gsdTalkJudgePrompt("Applied and merged.", thread, undefined, {
		name: "Riley",
		said: [
			"Approved - go ahead with action item 1: apply it",
			"update alex's agent",
		],
	});
	expect(typed).toContain("The user is Riley");
	expect(typed).toContain("- update alex's agent");
	expect(typed.indexOf("- Approved - go ahead")).toBeGreaterThan(
		typed.indexOf("Alex's agent: Is it applied?"),
	);
	expect(typed).toContain("made or approved the very decision it reports");
	expect(gsdTalkJudgePrompt("Applied.", thread)).not.toContain(
		"own latest messages",
	);
});
