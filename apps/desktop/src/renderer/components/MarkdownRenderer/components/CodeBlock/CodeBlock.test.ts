import { expect, test } from "bun:test";
import {
	isRtlText,
	listMarker,
	looksLikeProse,
	markRtlLines,
	regenerateMessage,
	selectedDraftText,
	toSlackTexty,
} from "./CodeBlock";

test("a drafted message is prose, commands and trees are not", () => {
	expect(
		looksLikeProse(
			"@Yoav it's not a quota issue, AWS just doesn't have g6.2xlarge left in our AZs.\n\nAny objections?",
		),
	).toBe(true);
	expect(looksLikeProse("bun run compile:app\ngit status")).toBe(false);
	expect(looksLikeProse("src/\n  index.ts\n  lib/")).toBe(false);
	// A draft whose lines skip the final period is still a draft.
	expect(
		looksLikeProse(
			"Hey, went over the Studio Usage tab - 3 things look off:\n\n2. Culling line dropping 149 → 40 users - the culling projects part of the query filters `software_version = '27.0.1'`. Week of Oct 18 that's 70 of 1,313 culling projects for flag users, the rest are on newer 27.x",
		),
	).toBe(true);
	expect(
		looksLikeProse(
			"curl -sf http://127.0.0.1:$ODIN_PORT/odin --data-urlencode action=worktree --data-urlencode repo=/Users/dan/dev/private/odin --data-urlencode name=fix -o out.json -w %{http_code}",
		),
	).toBe(false);
	// A long English comment doesn't make code a draft.
	expect(
		looksLikeProse(
			"key = os.environ['KEY']\n# Handle a key that may be stored on a single line in the secrets manager format\nif not key:\n    raise ValueError(key)",
		),
	).toBe(false);
	// A list of package names on one line is not a draft.
	expect(
		looksLikeProse(
			"xvfb xauth libgtk-3-0t64 libgbm1 libasound2t64 libnss3 libxss1 libatk-bridge2.0-0t64 libcups2t64 libxtst6 libsecret-1-0 fonts-liberation",
		),
	).toBe(false);
	// A draft that names an instance type or two is still a draft.
	expect(
		looksLikeProse(
			"g6 capacity is out in our zones so I'm checking why the fallback to g4 isn't working yet",
		),
	).toBe(true);
	// Hebrew drafts rarely end a line with a period.
	expect(
		looksLikeProse("לגבי האיטיות - נראה לי שהבעיה בhost\n1. תפתחי Settings"),
	).toBe(true);
	// A Slack-bold header on its own line is not a code comment: a release-notes
	// draft with *Major Updates* still reads as prose.
	expect(
		looksLikeProse(
			"Odin 1.1.13 is out\n\n*Major Updates*\n- Meeting prep: a session checks the facts, drafts what to say, and keeps your standing instructions per meeting for next time\n\n*New Features (Requested)*\n- Phone: Start asks for context and where to run the task, like on your Mac",
		),
	).toBe(true);
});

test("a Slack mention copies as a real mention, markup as formatting", () => {
	expect(
		JSON.parse(toSlackTexty("<@U0123456789> you're *right*, see `x`")),
	).toEqual({
		ops: [
			{
				insert: "@U0123456789",
				attributes: {
					slackmention: {
						id: "U0123456789",
						label: "@U0123456789",
						mention: false,
						unverified: false,
					},
				},
			},
			{ insert: " you're " },
			{ insert: "right", attributes: { bold: true } },
			{ insert: ", see " },
			{ insert: "x", attributes: { code: true } },
			{ insert: "\n" },
		],
	});
});

test("a ``` fence copies as a Slack code block", () => {
	expect(
		JSON.parse(toSlackTexty("1. add:\n```\n[sso]\nregion = *x*\n```\n2. done")),
	).toEqual({
		ops: [
			{ insert: "1. add:\n" },
			{ insert: "[sso]" },
			{ insert: "\n", attributes: { "code-block": true } },
			{ insert: "region = *x*" },
			{ insert: "\n", attributes: { "code-block": true } },
			{ insert: "2. done" },
			{ insert: "\n" },
		],
	});
});

test("a known name labels the mention", () => {
	const [mention] = JSON.parse(
		toSlackTexty("<@U0123456789> hi", { U0123456789: "Ayelet Holtzman Ravid" }),
	).ops;
	expect(mention.insert).toBe("@Ayelet Holtzman Ravid");
	expect(mention.attributes.slackmention.id).toBe("U0123456789");
});

test("a copied Hebrew line starts with a right-to-left mark, English lines don't", () => {
	expect(markRtlLines("שלום\n1. תפתחי Settings\nPlease review")).toBe(
		"\u200Fשלום\n\u200F1. תפתחי Settings\nPlease review",
	);
	expect(markRtlLines("\u200Fשלום")).toBe("\u200Fשלום");
});

test("a draft reads right-to-left when most of its letters are Hebrew, whatever comes first", () => {
	expect(
		isRtlText("btw כרגע בעמוד הbilling שלהם התשלום הבא מציג את כל החודשים"),
	).toBe(true);
	expect(isRtlText("<@U0123456789> יכול לבדוק שוב?")).toBe(true);
	expect(isRtlText("Can you check the invoice for Acme? CC שירה")).toBe(false);
	expect(isRtlText("git status")).toBe(false);
});

test("Regenerate sends the draft with the voice change just saved", () => {
	const rule = regenerateMessage("Hey, fixed it.", { note: "no greetings" });
	expect(rule).toContain("no greetings");
	expect(rule.endsWith("Hey, fixed it.")).toBe(true);
	const rewrite = regenerateMessage("Hey, fixed it.", { rewrite: "fixed" });
	expect(rewrite).toContain("fixed\n\nThe draft:\n\nHey, fixed it.");
});

test("a copied quote keeps its list numbers and bullets", () => {
	expect(listMarker(true, 1, 0)).toBe("1. ");
	expect(listMarker(true, 3, 0)).toBe("3. ");
	expect(listMarker(false, 1, 0)).toBe("- ");
	expect(listMarker(false, 2, 1)).toBe("   - ");
	expect(listMarker(true, 2, 2)).toBe("      2. ");
});

test("a hand-selected Hebrew draft copies with RLM marks, and whole keeps its mentions", () => {
	const draft = "<@U1>\nמצפין את הDB (AES)\nhttps://x.y";
	const shown = "@Yoav\nמצפין את הDB (AES)\nhttps://x.y";
	expect(selectedDraftText(`${shown}\n`, shown, draft)).toBe(
		"<@U1>\n\u200Fמצפין את הDB (AES)\nhttps://x.y",
	);
	expect(selectedDraftText("מצפין את הDB", shown, draft)).toBe(
		"\u200Fמצפין את הDB",
	);
});
