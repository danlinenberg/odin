import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { remoteConnectLine } from "shared/odin-screen-status";
import { isAllowOnceItem } from "./action-items";
import {
	ActionItemRow,
	actionItemEntries,
	actionItemList,
	applyLines,
	applyQueue,
	arrived,
	autoSsoLogin,
	bangCommandNotes,
	bangCommands,
	bashCommandOf,
	cantReadSessionFolder,
	commandItem,
	commandLabel,
	currentTurn,
	earlierCommandHomes,
	earlierCommandItem,
	earlierCommandsText,
	elapsedLabel,
	filedUnder,
	hasReplyBeside,
	interruptClaude,
	isAnswerItem,
	isApprovalItem,
	isDoneItem,
	isEchoed,
	isYouOnly,
	itemDetail,
	itemOptions,
	itemReply,
	itemsFoldLabel,
	keepFolded,
	LIMIT_HIT_RE,
	lastActionsId,
	latestView,
	launchAttachments,
	launchRequest,
	leavePhase,
	localCommand,
	messageAttachments,
	modelAlias,
	modelVersion,
	movedHere,
	needsClaudeLogin,
	nextHostStep,
	onItsWay,
	opensTerminalScreen,
	outputTokens,
	queuedAfterAll,
	rewindable,
	segments,
	shownTldr,
	shrankBelow,
	sitsInBox,
	slackDraftText,
	splitActionItems,
	splitEarlier,
	startsTurn,
	ToolGroup,
	tokenLabel,
	toolDescription,
	transcriptPath,
	turnNotRecorded,
	userText,
	withoutAttachments,
	withoutDeleted,
	withoutDraftCopies,
	withoutMediaPaths,
	workedAround,
	yourQueued,
} from "./ChatView";
import { unrecordedSteps } from "./screen-steps";

describe("ChatView transcript", () => {
	test("files the transcript under the cwd with non-alphanumerics as dashes", () => {
		expect(transcriptPath("/Users/d", "/Users/d/dev/x.y", "abc")).toBe(
			"/Users/d/.claude/projects/-Users-d-dev-x-y/abc.jsonl",
		);
	});

	test("user text drops hook chatter and shows a slash command as itself", () => {
		expect(userText("<system-reminder>x</system-reminder>")).toBeNull();
		expect(userText("<command-name>/compact</command-name>")).toBe("/compact");
		expect(userText("hi <system-reminder>x</system-reminder>")).toBe("hi");
	});

	test("a built-in command's caveat doesn't show", () => {
		expect(
			userText("<local-command-caveat>Caveat: ...</local-command-caveat>"),
		).toBeNull();
	});

	test("a ! block becomes a command to run; other blocks don't", () => {
		const text = [
			"Run this:",
			"```",
			"! aws sso login",
			"```",
			"Not this:",
			"```bash",
			"ls -la",
			"```",
			"```",
			"!echo a &&",
			"echo b",
			"```",
		].join("\n");
		expect(bangCommands(text)).toEqual(["aws sso login", "echo a &&\necho b"]);
	});

	test("a ! command's note is the line Claude wrote above it", () => {
		const text = [
			"A read-only preview of the branch:",
			"```",
			"! git log -1",
			"```",
			"```",
			"! git reset --hard",
			"```",
			"- Then check it with `git status`:",
			"",
			"```",
			"! git status",
			"```",
		].join("\n");
		expect(bangCommandNotes(text)).toEqual({
			"git log -1": "A read-only preview of the branch:",
			"git status": "Then check it with `git status`:",
		});
	});

	test("a ! command goes under its own item, else the one naming it, else the one saying run", () => {
		const items = [
			"Optional: install the Datadog agent now (you only):",
			"Approve terraform PR #1234",
			"Reboot the box with `aws ec2 reboot-instances`",
		];
		const agent =
			'DD_API_KEY=x bash -c "$(curl -L https://install.datadoghq.com/scripts/install_script_agent7.sh)"';
		const reboot = "aws ec2 reboot-instances --instance-ids i-0abc";
		expect(commandItem(reboot, items, [[], [reboot], []])).toBe(1);
		expect(commandItem(agent, items)).toBe(0);
		expect(commandItem(reboot, items)).toBe(2);
		expect(commandItem("gh pr merge 1234", items)).toBe(1);
		expect(commandItem("ls", ["Decide the branch", "Press Run below"])).toBe(1);
		expect(commandItem("ls", ["Merge #12", "Pruned the runner"])).toBe(-1);
	});

	test("a message sent mid-turn shows as yours, its image too", () => {
		const items = applyLines(
			[],
			[
				{
					type: "attachment",
					uuid: "q1",
					attachment: {
						type: "queued_command",
						prompt: [
							{ type: "text", text: "also this[Image #1]" },
							{
								type: "image",
								source: {
									type: "base64",
									media_type: "image/png",
									data: "AAAA",
								},
							},
						],
					},
				},
			],
		);
		expect(items).toEqual([
			{
				kind: "user",
				id: "q1:0",
				text: "also this",
				images: ["data:image/png;base64,AAAA"],
			},
		]);
	});

	test("a pasted image shows in its bubble, minus the [Image #N] tag", () => {
		const image = {
			type: "image",
			source: { type: "base64", media_type: "image/png", data: "AAAA" },
		};
		const items = applyLines(
			[],
			[
				{
					type: "user",
					uuid: "u1",
					message: {
						content: [{ type: "text", text: "[Image #2] look" }, image],
					},
				},
				{ type: "user", uuid: "u2", message: { content: [image] } },
			],
		);
		expect(items).toEqual([
			{
				kind: "user",
				id: "u1:0",
				text: "look",
				images: ["data:image/png;base64,AAAA"],
			},
			{
				kind: "user",
				id: "u2",
				text: "",
				images: ["data:image/png;base64,AAAA"],
			},
		]);
	});

	test("your /compact and its output fold into the compaction row", () => {
		const items = applyLines(
			[],
			[
				{ type: "system", subtype: "compact_boundary", uuid: "b" },
				{
					type: "user",
					uuid: "c",
					message: {
						content:
							"<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args></command-args>",
					},
				},
				{
					type: "user",
					uuid: "o",
					message: {
						content:
							"<local-command-stdout>\x1b[2mCompacted (ctrl+o to see full summary)\x1b[22m\nPreCompact [x] completed successfully</local-command-stdout>",
					},
				},
				{
					type: "user",
					uuid: "n",
					message: { content: "<command-name>/cost</command-name>" },
				},
			],
		);
		expect(items.map((item) => item.kind)).toEqual(["compact", "user"]);
	});

	test("a compaction is one row with its summary folded in, not a message", () => {
		const items = applyLines(
			[],
			[
				{
					type: "system",
					subtype: "compact_boundary",
					uuid: "b",
					timestamp: "2026-10-08T09:32:51.520Z",
					compactMetadata: { preTokens: 378462, postTokens: 41000 },
				},
				{
					type: "user",
					uuid: "s",
					isCompactSummary: true,
					message: { content: "Summary: long" },
				},
			],
		);
		expect(items).toEqual([
			{
				kind: "compact",
				id: "b",
				at: Date.parse("2026-10-08T09:32:51.520Z"),
				preTokens: 378462,
				postTokens: 41000,
				durationMs: undefined,
				summary: "Summary: long",
			},
		]);
	});

	test("a tool result fills in its tool row; meta lines are skipped", () => {
		const items = applyLines(
			[],
			[
				{ type: "user", uuid: "u1", message: { content: "fix it" } },
				{ type: "user", uuid: "m", isMeta: true, message: { content: "meta" } },
				{
					type: "assistant",
					uuid: "a1",
					message: {
						content: [
							{ type: "text", text: "On it." },
							{
								type: "tool_use",
								id: "t1",
								name: "Bash",
								input: { command: "ls" },
							},
						],
					},
				},
			],
		);
		const done = applyLines(items, [
			{
				type: "user",
				uuid: "r1",
				message: {
					content: [
						{ type: "tool_result", tool_use_id: "t1", content: "a.ts" },
					],
				},
			},
		]);
		expect(done.map((item) => item.kind)).toEqual(["user", "text", "tool"]);
		expect(done[2]).toMatchObject({ kind: "tool", result: "a.ts" });
		expect(done[0]).toBe(items[0]);
	});

	test("tool runs fold into one group", () => {
		const tool = (id: string, name: string) =>
			({ kind: "tool", id, name, input: {} }) as const;
		const out = segments([
			{ kind: "text", id: "a", text: "hi" },
			tool("1", "Bash"),
			tool("2", "Bash"),
			tool("3", "Read"),
			{ kind: "text", id: "b", text: "done" },
		]);
		expect(out.length).toBe(3);
		expect((out[1] as unknown[]).length).toBe(3);
	});

	test("narration between two runs stays visible; only tools fold", () => {
		const tool = (id: string, name: string) =>
			({ kind: "tool", id, name, input: {} }) as const;
		const out = segments([
			{ kind: "text", id: "a", text: "first" },
			tool("1", "Bash"),
			{ kind: "text", id: "b", text: "next" },
			tool("2", "Bash"),
			{ kind: "text", id: "c", text: "and" },
			tool("3", "Write"),
			{ kind: "text", id: "d", text: "done" },
		]);
		expect(out.map((s) => (Array.isArray(s) ? s.length : s.id))).toEqual([
			"a",
			1,
			"b",
			1,
			"c",
			1,
			"d",
		]);
	});

	test("action items split off in the shapes agents write them", () => {
		expect(splitActionItems("Done.\n\nACTION ITEMS:\n1. Merge it")).toEqual({
			body: "Done.",
			actions: "1. Merge it",
		});
		expect(splitActionItems("x\n**ACTION ITEMS:** none - all shipped")).toEqual(
			{
				body: "x",
				actions: "none - all shipped",
			},
		);
		expect(splitActionItems("## Action items\n- a").actions).toBe("- a");
		expect(splitActionItems("no list here").actions).toBeNull();
	});

	test("only the latest reply with action items shows its card", () => {
		const text = (id: string, t: string) => ({
			kind: "text" as const,
			id,
			text: t,
		});
		expect(
			lastActionsId([
				text("a", "x\nACTION ITEMS:\n1. Merge it"),
				text("b", "y\nACTION ITEMS:\n1. Merge it"),
				text("c", "no list here"),
			]),
		).toBe("b");
		expect(lastActionsId([text("a", "no list")])).toBeUndefined();
	});

	test("the action items card stays after you answer it", () => {
		const reply = {
			kind: "text" as const,
			id: "a",
			text: "x\nACTION ITEMS:\n1. Merge it",
		};
		expect(
			lastActionsId([reply, { kind: "user", id: "u", text: "do 1" }]),
		).toBe("a");
	});

	test("a card told to go collapses away before it leaves the tree", () => {
		expect(leavePhase("open", false)).toBe("leaving");
		expect(leavePhase("entering", false)).toBe("leaving");
		expect(leavePhase("gone", false)).toBe("gone");
	});

	test("a card that comes late to its row fades in; one on its way out grows back", () => {
		expect(leavePhase("gone", true)).toBe("entering");
		expect(leavePhase("leaving", true)).toBe("open");
		expect(leavePhase("open", true)).toBe("open");
	});

	test("the TL;DR stays while Claude works, without its Needs you mark", () => {
		const fresh = {
			last: "Merge it",
			urgency: "needs-you" as const,
			long: true,
		};
		expect(shownTldr(fresh, { working: true, tldrOnly: false })).toEqual({
			...fresh,
			urgency: null,
		});
		expect(shownTldr(fresh, { working: false, tldrOnly: false })).toEqual(
			fresh,
		);
		expect(shownTldr(fresh, { working: false, tldrOnly: true })).toEqual({
			...fresh,
			urgency: null,
		});
		expect(shownTldr(null, { working: true, tldrOnly: false })).toBeNull();
	});

	test("an item's tooltip is the reply paragraph that explains it", () => {
		const body =
			"Pushed the docs.\n\n`training-profiles.md` lists profiles that no longer exist.\n\nThe notifications bug and the Pic-Time auth bug both 500 on retry.";
		expect(
			itemDetail(
				"Tell me what to do with `training-profiles.md` [delete | keep]",
				body,
			),
		).toBe("`training-profiles.md` lists profiles that no longer exist.");
		expect(
			itemDetail(
				"Tell me whether to ticket the notifications and Pic-Time auth bugs",
				body,
			),
		).toStartWith("The notifications bug");
		expect(itemDetail("Restart Odin dev", body)).toBeNull();
	});

	test("a paragraph that names the item by number explains it", () => {
		const body =
			"Built the picker.\n\n**Limit:** SSM-only access is still waiting on your answer (item 3 below).";
		expect(itemDetail("Choose access for the box", body, 3)).toStartWith(
			"**Limit:**",
		);
		expect(itemDetail("Choose access for the box", body, 13)).toBeNull();
	});

	test("action items list one entry per numbered or bulleted line", () => {
		expect(actionItemList("1. Merge it\n2) Check `x` works")).toEqual([
			"Merge it",
			"Check `x` works",
		]);
		expect(actionItemList("- a\n* b")).toEqual(["a", "b"]);
		expect(actionItemList("none - all shipped")).toEqual([]);
	});

	test("a fenced block between items belongs to the item above it", () => {
		const fence = "   ```\n   ! echo a\n   - not an item\n   ```";
		expect(
			actionItemEntries(`1. Install the agent:\n${fence}\n2. Approve the PR`),
		).toEqual([
			{ text: "Install the agent:", fences: [fence] },
			{ text: "Approve the PR", fences: [] },
		]);
		expect(bangCommands(fence)).toEqual(["echo a\n- not an item"]);
	});

	test("a command written under its item gets its Run button there, labelled by its line", () => {
		const block = [
			"1. Sign in again before 23:18 UTC (you only)",
			"   Sign in to AWS SSO again (opens the browser):",
			"   ```",
			"   ! aws sso login --sso-session acme",
			"   ```",
			"2. Test a remote session in the Windows VM [test now | skip]",
		].join("\n");
		const entries = actionItemEntries(block);
		const command = "aws sso login --sso-session acme";
		expect(entries.map((e) => e.text)).toEqual([
			"Sign in again before 23:18 UTC (you only)",
			"Test a remote session in the Windows VM [test now | skip]",
		]);
		expect(
			commandItem(
				command,
				entries.map((e) => e.text),
				entries.map((e) => e.fences.flatMap(bangCommands)),
			),
		).toBe(0);
		expect(commandLabel(bangCommandNotes(block)[command] ?? "")).toBe(
			"Sign in to AWS SSO again (opens the browser)",
		);
	});

	test("an item asking you to approve something gets the Approve button", () => {
		expect(
			isApprovalItem("Approve a commit and PR, or tell me to hold. (you only)"),
		).toBe(true);
		expect(isApprovalItem("**Approve** the plan")).toBe(true);
		expect(isApprovalItem("Decide whether to approve the PR")).toBe(false);
		expect(isApprovalItem("Approved PRs need nothing")).toBe(false);
	});

	test("an item asking you to tell Claude something gets a reply box", () => {
		expect(isAnswerItem("Tell me the target seniority.")).toBe(true);
		expect(isAnswerItem("**Pick** a name")).toBe(true);
		expect(isAnswerItem("Merge PR #12")).toBe(false);
		expect(
			isAnswerItem("Tell me when you have authorized, so I can run the test."),
		).toBe(false);
		expect(
			isDoneItem("Tell me when you have authorized, so I can run the test."),
		).toBe(true);
		expect(isDoneItem("Let me know once it is merged")).toBe(true);
		expect(isDoneItem("Tell me the target seniority.")).toBe(false);
		expect(isDoneItem("Tell me when to ship [today | tomorrow]")).toBe(false);
	});

	test("a choice names Odin as the actor, never Claude", () => {
		expect(
			itemOptions(
				"The comment reply: [Claude posts it on the Notion comment | Dan posts it]",
			).options,
		).toEqual(["Odin posts it on the Notion comment", "Dan posts it"]);
		expect(
			itemOptions("Free 17 GB [Claude app data | caches]").options,
		).toEqual(["Claude app data", "caches"]);
	});

	test("trailing [A | B] choices become buttons", () => {
		expect(itemOptions("Tell me the format [CSV | shareable page].")).toEqual({
			text: "Tell me the format",
			options: ["CSV", "shareable page"],
		});
		expect(itemOptions("Open [the PR](https://x)").options).toEqual([]);
		expect(itemOptions("(you only) Double scan: [skip it] / [fix it]")).toEqual(
			{ text: "(you only) Double scan:", options: ["skip it", "fix it"] },
		);
		expect(itemOptions("Reviewers: [ask ____ to review the 3 PRs]")).toEqual({
			text: "Reviewers:",
			options: ["ask ____ to review the 3 PRs"],
		});
		expect(itemOptions("Free 17 GB more [Claude app data]").options).toEqual(
			[],
		);
		expect(
			itemOptions(
				"Update main now. [yes | after [#826](https://x/826) merges]",
			),
		).toEqual({
			text: "Update main now.",
			options: ["yes", "after #826 merges"],
		});
		expect(
			itemOptions("Decide #903 [merge | close] [https://x/903](https://x/903)"),
		).toEqual({
			text: "Decide #903 [https://x/903](https://x/903)",
			options: ["merge", "close"],
		});
		expect(itemOptions("Decide [merge | close] https://x/903")).toEqual({
			text: "Decide https://x/903",
			options: ["merge", "close"],
		});
		expect(
			itemOptions(
				"Where the monitors post: [Keep #infra-alerts] [Odin switches them] [Both]",
			),
		).toEqual({
			text: "Where the monitors post:",
			options: ["Keep #infra-alerts", "Odin switches them", "Both"],
		});
		expect(itemOptions("Decide #903: [merge] [close] https://x/903")).toEqual({
			text: "Decide #903: https://x/903",
			options: ["merge", "close"],
		});
		expect(itemOptions("See [a](https://x) [b](https://y)").options).toEqual(
			[],
		);
		expect(itemOptions("Tell me the seniority.").options).toEqual([]);
		expect(
			itemOptions("Pick a fix [extension | write around it] (you only)"),
		).toEqual({
			text: "Pick a fix",
			options: ["extension", "write around it"],
		});
	});
});

test("a !local block is for your computer, a plain ! block for the session", () => {
	const text =
		"```\n!local open ~/Downloads\n```\n\n```\n! gh auth status\n```";
	const [mine, session] = bangCommands(text);
	expect(localCommand(mine ?? "")).toBe("open ~/Downloads");
	expect(localCommand(session ?? "")).toBeNull();
});

describe("launchAttachments - the images and videos a launch prompt attached", () => {
	test("lists image and video paths, skipping other files and the ffmpeg hint", () => {
		const prompt = [
			"Task: fix it",
			"",
			"Attached files - read them before starting:",
			"/Users/dan/dev/.odin/attachments/a b.png",
			"/Users/dan/dev/.odin/attachments/clip.mp4",
			"/Users/dan/dev/.odin/attachments/notes.txt",
			"",
			"Videos can't be read directly - pull frames first.",
		].join("\n");
		expect(launchAttachments(prompt)).toEqual([
			"/Users/dan/dev/.odin/attachments/a b.png",
			"/Users/dan/dev/.odin/attachments/clip.mp4",
		]);
		expect(launchAttachments("Task: no files")).toEqual([]);
	});

	test("includes a path on its own line in the request", () => {
		const prompt =
			"Task: stuck\n\n/Users/dan/.odin/attachments/shot.png\n\nWork in the current workspace.";
		expect(launchAttachments(prompt)).toEqual([
			"/Users/dan/.odin/attachments/shot.png",
		]);
	});

	test("a title that is only a pasted screenshot's path counts", () => {
		const prompt =
			"Task: /Users/dan/.odin/attachments/shot.png\n\nWork in the current workspace.";
		expect(launchAttachments(prompt)).toEqual([
			"/Users/dan/.odin/attachments/shot.png",
		]);
		expect(
			launchAttachments("Task: /Users/dan/notes.txt\n\nWork in it."),
		).toEqual([]);
	});
});

describe("withoutMediaPaths - the folded request minus the paths its previews show", () => {
	test("drops a path line, or a title that is one, only once its preview shows", () => {
		const request = "Task: /a/shot.png\n\nSee also\n/a/clip.mp4";
		expect(
			withoutMediaPaths(request, new Set(["/a/shot.png", "/a/clip.mp4"])),
		).toBe("See also");
		expect(withoutMediaPaths(request, new Set(["/a/shot.png"]))).toBe(
			"See also\n/a/clip.mp4",
		);
		expect(withoutMediaPaths(request, new Set())).toBe(request);
	});
});

describe("messageAttachments - the images and videos a typed message names", () => {
	test("a follow-up's screenshot path after the words, the host's copy included", () => {
		expect(
			messageAttachments(
				"why? /home/ubuntu/.odin/files/0-1792585952956-7y4nec.png",
			),
		).toEqual(["/home/ubuntu/.odin/files/0-1792585952956-7y4nec.png"]);
		expect(messageAttachments("look /Users/dan/shot.png please")).toEqual([
			"/Users/dan/shot.png",
		]);
	});

	test("a path with spaces and dots in it, up to its own extension", () => {
		expect(
			messageAttachments(
				"see /Users/dan/v1.2 notes/Screenshot 2026-10-21 at 15.32.11.png.",
			),
		).toEqual(["/Users/dan/v1.2 notes/Screenshot 2026-10-21 at 15.32.11.png"]);
	});

	test("two paths on a line, a video, and a file that is neither", () => {
		expect(
			messageAttachments(
				"/Users/dan/notes.txt and /Users/dan/a.png /home/u/.odin/files/1-clip.mov\nnothing here",
			),
		).toEqual(["/Users/dan/a.png", "/home/u/.odin/files/1-clip.mov"]);
		expect(messageAttachments("run ./build.png now")).toEqual([]);
	});
});

describe("withoutAttachments - a typed message minus the paths its previews show", () => {
	const copy = "/home/ubuntu/.odin/files/0-shot.png";

	test("a path at the end or start of a line goes, one mid-sentence stays", () => {
		expect(withoutAttachments(`why? ${copy}`, new Set([copy]))).toBe("why?");
		expect(withoutAttachments(`${copy} why?`, new Set([copy]))).toBe("why?");
		expect(withoutAttachments(`see ${copy} here`, new Set([copy]))).toBe(
			`see ${copy} here`,
		);
	});

	test("a line that was only paths goes; a path not yet shown stays", () => {
		expect(
			withoutAttachments(
				`look\n${copy} /a/b.png\nok`,
				new Set([copy, "/a/b.png"]),
			),
		).toBe("look\nok");
		expect(withoutAttachments(`why? ${copy}`, new Set())).toBe(`why? ${copy}`);
	});
});

describe("launchRequest - the request you typed, without the launcher's scaffolding", () => {
	test("folds a task prompt to its title, before the attachment list", () => {
		const prompt = [
			"Task: improve text formatting",
			"",
			"Attached files - read them before starting:",
			"/Users/dan/dev/.odin/attachments/a.png",
			"",
			"Work in the current workspace. Investigate, make the changes.",
		].join("\n");
		expect(launchRequest(prompt)).toBe("Task: improve text formatting");
	});

	test("keeps the description and folds at the first scaffold block", () => {
		const prompt = [
			"Task: ship the thing",
			"",
			"Make it fast.\nAnd small.",
			"",
			"Standing rules - follow each one whenever its situation comes up during this session, without being asked:\n- When you open a pull request: auto merge",
			"",
			"Work in the current workspace. Investigate.",
		].join("\n");
		expect(launchRequest(prompt)).toBe(
			"Task: ship the thing\n\nMake it fast.\nAnd small.",
		);
	});

	test("folds a skill launch at the guidelines the person added", () => {
		const prompt = [
			"/triage ODIN-12",
			"",
			"Context and guidelines from me for this session - keep them in mind throughout:\nUse the staging DB.",
		].join("\n");
		expect(launchRequest(prompt)).toBe("/triage ODIN-12");
	});

	test("returns null for a typed message with no scaffolding", () => {
		expect(launchRequest("Can you check the build?\n\nThanks")).toBeNull();
		expect(launchRequest("Task: only a title")).toBeNull();
	});
});

describe("isYouOnly", () => {
	test("a plain (you only) item gets no button", () => {
		expect(isYouOnly("Reload the Odin window (you only).")).toBe(true);
	});
	test("an item Claude can do, or one asking for an answer, still gets one", () => {
		expect(isYouOnly("Look at #740 if CI fails.")).toBe(false);
		expect(isYouOnly("Tell me which repo to use (you only).")).toBe(false);
	});
});

describe("isAllowOnceItem", () => {
	test("an item the rules forbid gets Allow once, (you only) or not", () => {
		expect(
			isAllowOnceItem(
				"Rules forbid me to do this: open the share and enter your password.",
			),
		).toBe(true);
		expect(
			isAllowOnceItem("Restart the worker - my rules forbid it (you only)"),
		).toBe(true);
	});
	test("other items, approvals and choices keep their own button", () => {
		expect(isAllowOnceItem("Reload the Odin window (you only).")).toBe(false);
		expect(isAllowOnceItem("Approve the forbidden write on prod")).toBe(false);
		expect(
			isAllowOnceItem("Pick how to run what my rules forbid [now | later]"),
		).toBe(false);
	});
});

describe("itemReply", () => {
	test("an empty answer box sends the item itself", () => {
		expect(itemReply("Tell me commit and push to update PR #760", "  ")).toBe(
			undefined,
		);
	});
	test("a typed answer, or Done for a tell-me-when item", () => {
		expect(itemReply("Tell me which repo to use", " odin ")).toBe("odin");
		expect(itemReply("Tell me when you have signed in", "")).toBe("Done");
	});
});

describe("toolDescription", () => {
	test("a command reads as the description Claude gave it", () => {
		expect(
			toolDescription({
				name: "Bash",
				input: { command: "gh pr checks 768 --watch", description: "Watch CI" },
			}),
		).toBe("Watch CI");
	});
	test("a file tool reads as the file it touched", () => {
		expect(
			toolDescription({
				name: "Edit",
				input: { file_path: "/a/b/ChatView.tsx" },
			}),
		).toBe("Edited ChatView.tsx");
	});
	test("a command with no description reads as what it does, in words", () => {
		const said = (command: string) =>
			toolDescription({ name: "Bash", input: { command } });
		expect(said("ls")).toBe("Listed files");
		expect(
			said(
				'cd /a/app && git log --oneline -1 && gh pr list --search "x y" | head',
			),
		).toBe("Checked the git history and listed pull requests");
		expect(
			said(
				"sed -n 1,80p src/handler.py; echo ---; sed -n 90,120p src/handler.py",
			),
		).toBe("Read handler.py");
		expect(said('grep -rn "a\\|b" . | grep -v test; ls; git status')).toBe(
			"Searched the files and listed files, +1 more",
		);
		expect(said("FOO=1 bun test src/x.test.ts")).toBe("Ran the tests");
		expect(said("echo hi")).toBe("Ran a command");
	});
});

test("output tokens count each message once, at its largest", () => {
	const line = (id: string, out: number, block: object) => ({
		type: "assistant",
		uuid: `${id}-${out}`,
		message: { id, usage: { output_tokens: out }, content: [block] },
	});
	const items = applyLines(
		[],
		[
			line("m1", 3, { type: "text", text: "Looking" }),
			line("m1", 400, { type: "tool_use", id: "t1", name: "Bash", input: {} }),
			line("m2", 1800, { type: "text", text: "Done" }),
		],
	);
	expect(outputTokens(items)).toBe(2200);
	expect(tokenLabel(840)).toBe("840");
	expect(tokenLabel(2200)).toBe("2.2k");
	expect(tokenLabel(12_400)).toBe("12k");
});

describe("elapsedLabel", () => {
	test("seconds, then minutes, then hours", () => {
		expect(elapsedLabel(42_000)).toBe("42s");
		expect(elapsedLabel(185_000)).toBe("3m 05s");
		expect(elapsedLabel(3_720_000)).toBe("1h 02m");
		expect(elapsedLabel(-5)).toBe("0s");
	});
});

test("a user turn keeps when it was sent", () => {
	const [item] = applyLines(
		[],
		[
			{
				type: "user",
				timestamp: "2026-10-10T10:00:00Z",
				message: { content: "hi" },
			},
		],
	);
	expect(item).toMatchObject({
		kind: "user",
		at: Date.parse("2026-10-10T10:00:00Z"),
	});
});

describe("splitEarlier", () => {
	const bytes = (text: string) => new TextEncoder().encode(text);
	const text = (data: Uint8Array) => new TextDecoder().decode(data);

	test("joins the cut line back together, and keeps the new cut", () => {
		// File: {"a":1}\n{"b":"é"}\n{"c":3}\n - the window began inside line two,
		// mid "é" (two bytes), and the earlier chunk ends at the same byte.
		const file = bytes('{"a":1}\n{"b":"é"}\n{"c":3}\n');
		const cut = file.indexOf(0xa9); // second byte of é
		const window = file.subarray(cut);
		const head = window.subarray(0, window.indexOf(10));
		const middle = splitEarlier(file.subarray(3, cut), head, false);
		expect(middle.lines).toEqual(['{"b":"é"}']);
		expect(text(middle.head)).toBe('":1}');
		const first = splitEarlier(file.subarray(0, 3), middle.head, true);
		expect(first.lines).toEqual(['{"a":1}']);
		expect(first.head.length).toBe(0);
	});
});

describe("applyQueue", () => {
	const op = (operation: string, content?: string) =>
		({ type: "queue-operation", operation, content }) as never;
	test("holds what Claude queued until it takes or drops it", () => {
		let queue = applyQueue(
			[],
			[op("enqueue", "first"), op("enqueue", "second")],
		);
		expect(queue).toEqual(["first", "second"]);
		queue = applyQueue(queue, [op("dequeue")]);
		expect(queue).toEqual(["second"]);
		queue = applyQueue(queue, [op("remove", "second")]);
		expect(queue).toEqual([]);
		// A task notice holds its place in the queue but is not shown as yours.
		const withNotice = applyQueue(
			[],
			[
				op("enqueue", "<task-notification>x</task-notification>"),
				op("enqueue", "mine"),
			],
		);
		expect(yourQueued(withNotice)).toEqual(["mine"]);
		expect(applyQueue(withNotice, [op("dequeue")])).toEqual(["mine"]);
		// Esc pulls everything back into the input.
		expect(applyQueue(withNotice, [op("popAll", "mine")])).toEqual([]);
	});
	test("a queued message reads as you wrote it, without the dismissal note", () => {
		const queue = applyQueue(
			[],
			[
				op(
					"enqueue",
					"why?\n\n(I dismissed these action items - do not list them again:\n- Rotate the key)",
				),
			],
		);
		expect(yourQueued(queue)).toEqual(["why?"]);
	});
	test("a message that lands as a turn leaves the queue, older leftovers too", () => {
		// A real log: a resume left a notice and "Continue" behind, so the
		// dequeue that took "dsasda" shifted "Continue" instead.
		let queue = applyQueue(
			[],
			[
				op("enqueue", "<task-notification>x</task-notification>"),
				op("enqueue", "Continue"),
				op("enqueue", "dsasda"),
				op("dequeue"),
			],
		);
		expect(yourQueued(queue)).toEqual(["Continue", "dsasda"]);
		queue = applyQueue(queue, [
			{ type: "user", message: { content: "dsasda" } } as never,
		]);
		expect(queue).toEqual([]);
		// Mid-turn, it lands as a queued_command attachment.
		queue = applyQueue(
			["later"],
			[{ attachment: { type: "queued_command", prompt: "later" } } as never],
		);
		expect(queue).toEqual([]);
	});
});

describe("ChatView sent bubble", () => {
	test("says what keeps it from a remote session", () => {
		expect(onItsWay({}, "box")).toBeUndefined();
		expect(onItsWay({ copying: true }, "box")).toBe(
			"Copying the attachments to box - goes to Odin once they are there",
		);
		expect(onItsWay({ waiting: true }, "box")).toStartWith("Waiting for box");
		expect(onItsWay({ waiting: true, moving: true }, "box")).toContain(
			"on this computer",
		);
	});
	const old = { kind: "user", id: "a", text: "earlier message" };
	test("a photo sent alone stays until a new row echoes it", () => {
		const sent = { text: "", seen: new Set(["a"]) };
		expect(isEchoed([old], sent)).toBe(false);
		expect(isEchoed([old, { kind: "user", id: "b", text: "" }], sent)).toBe(
			true,
		);
	});
	test("an older row with the same words is not the echo", () => {
		const sent = { text: "ok", seen: new Set(["a"]) };
		expect(isEchoed([{ ...old, text: "ok then" }], sent)).toBe(false);
	});
	test("a slash command with args is echoed by its name's row", () => {
		const sent = { text: "/review\n\nfix the tests", seen: new Set(["a"]) };
		expect(isEchoed([old], sent)).toBe(false);
		expect(isEchoed([{ ...old, id: "b", text: "/review-all" }], sent)).toBe(
			false,
		);
		expect(isEchoed([{ ...old, id: "b", text: "/review" }], sent)).toBe(true);
	});
});

describe("queuedAfterAll - a Not delivered message Claude queued", () => {
	const lost = { text: "another example", lost: true };
	test("finds it in the queue, behind its image mark", () => {
		expect(queuedAfterAll([lost], ["[Image #1] another example"])).toEqual([
			lost,
		]);
	});
	test("leaves one not in the queue, not lost, or without text", () => {
		const queue = ["[Image #1] something else"];
		expect(queuedAfterAll([lost], queue)).toEqual([]);
		expect(
			queuedAfterAll([{ text: "something else", lost: false }], queue),
		).toEqual([]);
		expect(queuedAfterAll([{ text: "", lost: true }], queue)).toEqual([]);
	});
});

describe("arrived - Claude took the sent message", () => {
	const sent = { text: "fix it", seen: new Set(["a"]) };
	const old = { kind: "user", id: "a" };
	test("nothing new and nothing queued: never got there", () => {
		expect(arrived([old], [], sent)).toBe(false);
	});
	test("queued mid-turn counts", () => {
		expect(arrived([old], ["fix it"], sent)).toBe(true);
	});
	test("any new user row counts - Claude rewrites some messages", () => {
		expect(arrived([old, { kind: "user", id: "b" }], [], sent)).toBe(true);
	});
});

describe("interruptClaude", () => {
	const idle = `❯ \n${"─".repeat(20)}\n  ⏵⏵ bypass permissions on (shift+tab to cycle)`;
	const busy = `✻ Cogitating… (5m 0s · ↓ 1k tokens)\n${"─".repeat(20)}\n❯ \n${"─".repeat(20)}\n  ⏵⏵ bypass permissions on`;
	const run = async (screens: (string | null)[]) => {
		const writes: string[] = [];
		const sent = await interruptClaude(
			async ({ data }) => writes.push(data),
			async () => ({ text: screens.shift() ?? null }),
			"pane",
		);
		return { sent, writes };
	};
	test("mid-turn: Ctrl+C, never Esc", async () => {
		expect(await run([busy])).toEqual({ sent: true, writes: ["\x03"] });
	});
	test("a host session still connecting: no Ctrl+C - it kills the connect helper", async () => {
		expect(await run(["\nOdin: connecting to i-0abc123...\n"])).toEqual({
			sent: false,
			writes: [],
		});
	});
	test("at the prompt: no Ctrl+C - it would stop the background agents", async () => {
		expect(await run([idle, idle])).toEqual({ sent: false, writes: [] });
	});
	test("the message Claude put back in its box is cleared", async () => {
		const restored = `${"─".repeat(20)}\n❯ line one\n  line two\n${"─".repeat(20)}\n  ⏵⏵ bypass permissions on`;
		expect(await run([busy, restored])).toEqual({
			sent: true,
			writes: ["\x03", "\x15\x7f\x15\x7f\x15"],
		});
	});
	test("an unreadable screen still interrupts", async () => {
		expect(await run([null])).toEqual({ sent: true, writes: ["\x03"] });
	});
});

describe("itemsFoldLabel - the action items card folds its own items", () => {
	test("open card offers to hide the items", () => {
		expect(itemsFoldLabel(false, 5)).toBe("Hide items");
	});
	test("folded card counts what it hides", () => {
		expect(itemsFoldLabel(true, 5)).toBe("Show 5 items");
		expect(itemsFoldLabel(true, 1)).toBe("Show 1 item");
	});
});

test("autoSsoLogin signs in on its own only for a fresh expired-token reply", () => {
	const text = "Token expired. Run 'aws sso login' to refresh.";
	const now = 1_800_000_000_000;
	expect(autoSsoLogin({ id: "a", text, at: now - 60_000 }, now)).toBe(true);
	expect(autoSsoLogin({ id: "b", text, at: now - 11 * 60_000 }, now)).toBe(
		false,
	);
	expect(autoSsoLogin({ id: "c", text }, now)).toBe(false);
	expect(autoSsoLogin({ id: "d", text: "all good", at: now }, now)).toBe(false);
});

test("LIMIT_HIT_RE matches Claude's usage and spend limit lines", () => {
	expect(
		LIMIT_HIT_RE.test(
			"You've hit your weekly limit · resets Oct 21, 4am (UTC)",
		),
	).toBe(true);
	expect(
		LIMIT_HIT_RE.test(
			"You’ve hit your individual spend limit · ask your admin",
		),
	).toBe(true);
	expect(LIMIT_HIT_RE.test("We hit the rate limit on the API.")).toBe(false);
});

describe("bashCommandOf", () => {
	// Claude's queue log keeps a queued `!` command's text without the `!`.
	test("tells a queued command from a typed message", () => {
		const ran = new Set(["git push origin main"]);
		expect(bashCommandOf("git push origin main", ran)).toBe(
			"git push origin main",
		);
		expect(bashCommandOf("!ls -la", ran)).toBe("ls -la");
		expect(bashCommandOf("why is this slow?", ran)).toBeNull();
	});
});

describe("commandItem fallback", () => {
	test("gives the button to the item that says to run it, not one that says apply", () => {
		const items = [
			"Approve terraform PR #1540, then comment `terrateam apply`: https://github.com/acme/terraform/pull/1540 (you only)",
			"Run the reset command above after #1540 applies (you only)",
		];
		expect(commandItem("systemctl show user.slice", items)).toBe(1);
	});

	test("an acronym the item names in capitals beats a word a choice item happens to share", () => {
		const items = [
			"Run the keychain unlock check and follow the result (you only)",
			"Run both IAM checks and tell me the results (you only)",
			"Choose a path for prod credentials [laptop-only, close #1432 | personal host, keep #1432 | shared host with one admin]",
		];
		for (const command of [
			"local aws iam list-attached-role-policies --role-name OdinSsmHost --profile prod --output table",
			"local aws iam simulate-principal-policy --profile prod --policy-source-arn arn:aws:iam::123456789012:role/OdinSsmHost --action-names secretsmanager:GetSecretValue --output text",
		])
			expect(commandItem(command, items)).toBe(1);
		expect(
			commandItem(
				"local security unlock-keychain ~/Library/Keychains/login.keychain-db",
				items,
			),
		).toBe(0);
	});
});

describe("an earlier reply's commands in the action items card", () => {
	const text = (id: string, t: string) => ({
		kind: "text" as const,
		id,
		text: t,
	});
	const checks =
		"Run these:\n\n```\n!local aws iam list-attached-role-policies --role-name OdinSsmHost\n```\n\nACTION ITEMS\n1. Run both IAM checks above";
	const later =
		"CI passed.\n\nACTION ITEMS\n1. Run the two IAM checks from my earlier message and tell me the results (you only)\n2. Choose a path [a | b]";

	test("the card's reply without commands borrows the latest earlier reply's", () => {
		const items = [
			text("a", checks),
			{ kind: "user" as const, id: "u", text: "ok" },
			text("b", later),
		];
		expect(earlierCommandsText(items, "b")).toBe(checks);
		// A reply with commands of its own keeps to them.
		expect(earlierCommandsText(items, "a")).toBeUndefined();
		expect(earlierCommandsText([text("b", later)], "b")).toBeUndefined();
		// An item that does not point back gets no borrowed commands.
		const unrelated =
			"Done.\n\nACTION ITEMS\n1. Close the stuck card on the board.";
		expect(
			earlierCommandsText([...items, text("c", unrelated)], "c"),
		).toBeUndefined();
		// "Run the three AWS commands" names commands this reply doesn't have.
		const named =
			"Approved.\n\nACTION ITEMS\n1. Run the three AWS commands, then delete the key file.";
		expect(earlierCommandsText([...items, text("d", named)], "d")).toBe(checks);
		expect(
			earlierCommandItem(
				"local aws iam list-attached-role-policies --role-name OdinSsmHost",
				["Run the three AWS commands, then delete the key file.", "Merge #12"],
			),
		).toBe(0);
	});

	test("an item naming View on my computer gets the latest earlier !view button, and only that", () => {
		const viewer =
			"Shared.\n\n```\n!view 43054 xzZdkOx6\n```\n\n```\n!local open ~/Downloads\n```\n\nACTION ITEMS\n1. Click View on my computer";
		const older =
			"First.\n\n```\n!view 37166 iydAXuDu\n```\n\nACTION ITEMS\n1. Click View on my computer";
		const ask =
			"Faster now.\n\nACTION ITEMS\n1. Click View on my computer and say how it is now (you only)";
		const items = [text("o", older), text("v", viewer), text("q", ask)];
		expect(earlierCommandsText(items, "q")).toBe(
			"```\n!view 43054 xzZdkOx6\n```",
		);
		// No earlier viewer: nothing to borrow.
		expect(earlierCommandsText([text("q", ask)], "q")).toBeUndefined();
	});

	test("each goes under the item that asks for it, and never to the card's foot", () => {
		const items = [
			"Run the two IAM checks from my earlier message and tell me the results (you only)",
			"Choose a path [a | b]",
		];
		expect(
			earlierCommandItem(
				"local aws iam list-attached-role-policies --role-name OdinSsmHost",
				items,
			),
		).toBe(0);
		// Named by nothing, but an item sends you back to run it.
		expect(earlierCommandItem("ls -la", items)).toBe(0);
		expect(
			earlierCommandItem("ls -la", ["Merge #12", "Decide the branch"]),
		).toBe(-1);
	});

	test("a page an earlier reply opens is not a command to run", () => {
		const checks = "Checks.\n\n```\n!local ls -la\n```";
		const pages =
			"Up.\n\n```\n!port 4001 /docs\n```\n\n```\n!port 4001 /\n```\n\nACTION ITEMS\n1. Look at the page";
		const ask = "Ready.\n\nACTION ITEMS\n1. Run the delete command above";
		const asked = ["Run the delete command above"];
		expect(earlierCommandItem("port 4001 /docs", asked)).toBe(-1);
		expect(earlierCommandItem("view 5901 pass", asked)).toBe(-1);
		expect(
			earlierCommandsText([text("p", pages), text("q", ask)], "q"),
		).toBeUndefined();
		// The reply with the commands is found past the one with only pages.
		expect(
			earlierCommandsText(
				[text("c", checks), text("p", pages), text("q", ask)],
				"q",
			),
		).toBe(checks);
	});

	test("an item that only shares words with an old command never takes it", () => {
		// A dropped plan's commands landed under an unrelated item on "prod", "profile", "host".
		const items = [
			"Decide on the 10 who'd gain prod DB credentials via hosts [allow | limit hosts to developer sets]",
			"Take #1555 out of draft and get it reviewed (you only)",
			"Turn on `prod` under Settings > Remote > AWS profiles on the host (you only)",
		];
		for (const command of [
			"local aws iam put-role-policy --profile prod --role-name OdinSsmHost --policy-name OdinHostClaudeSecret",
			"local aws secretsmanager describe-secret --profile prod --region us-east-1 --secret-id /prod/services/odin-host-claude",
		])
			expect(earlierCommandItem(command, items)).toBe(-1);
	});
});

describe("nextHostStep - a remote pane's connect step, read off its screen", () => {
	const rule = "─".repeat(40);
	const claude = `${rule}\n❯\n${rule}\n  ⏵⏵ bypass permissions on (shift+tab to cycle)\n`;
	const shell = "$ \n";
	const step = (
		last: Parameters<typeof nextHostStep>[0]["last"],
		connecting: string | undefined,
		screen: string | null,
		terminal = true,
	) => nextHostStep({ last, connecting, screen, terminal });

	test("connecting, then connected once Claude is drawn", () => {
		const line = "\nOdin: connecting to i-0abc123...\n";
		expect(step(undefined, remoteConnectLine(line), line)).toBe("connecting");
		expect(step("connecting", undefined, claude)).toBe("connected");
	});

	test("disconnected when Claude leaves the pane, or the pane ends", () => {
		expect(step("connected", undefined, shell)).toBe("disconnected");
		expect(step("connected", undefined, null, false)).toBe("disconnected");
	});

	test("connected again once Claude is drawn after a disconnect", () => {
		// A read between repaints, or a drop the pane reconnected from, said
		// Claude was gone; the next read shows it back. Disconnected used to
		// stay on screen for the rest of the session.
		expect(step("disconnected", undefined, claude)).toBe("connected");
		expect(step("failed", undefined, claude)).toBe("connected");
	});

	test("a failed connect stays failed", () => {
		const failed =
			"\nOdin: connecting to i-0abc123...\n\nOdin: could not connect: TargetNotConnected\n";
		expect(step("failed", remoteConnectLine(failed), failed)).toBeUndefined();
		expect(step("failed", undefined, null, false)).toBeUndefined();
	});

	test("a drop reads as connecting again, not disconnected", () => {
		const dropped = "\nOdin: connection lost - reconnecting to i-0abc123...\n";
		expect(step("connected", remoteConnectLine(dropped), dropped)).toBe(
			"connecting",
		);
	});

	test("leaves the step alone when the screen says nothing new", () => {
		expect(step("connected", undefined, claude)).toBeUndefined();
		expect(step("connected", undefined, null)).toBeUndefined();
		expect(step("disconnected", undefined, shell)).toBeUndefined();
	});
});

describe("currentTurn - the turn the Working row shows", () => {
	const tool = (uuid: string, msg: string, out: number, id: string) => ({
		type: "assistant",
		uuid,
		message: {
			id: msg,
			usage: { output_tokens: out },
			content: [{ type: "tool_use", id, name: "Bash", input: {} }],
		},
	});
	const items = applyLines(
		[],
		[
			{
				type: "user",
				uuid: "u1",
				timestamp: "2026-10-10T10:00:00Z",
				message: { content: "first" },
			},
			tool("a1", "m1", 50, "t1"),
			{
				type: "user",
				uuid: "u2",
				timestamp: "2026-10-10T10:05:00Z",
				message: { content: "second" },
			},
			tool("a2", "m2", 120, "t2"),
			tool("a3", "m3", 30, "t3"),
		],
	);

	test("began with your last message and holds the steps since", () => {
		const turn = currentTurn(items, true);
		expect(turn.id).toBe("u2");
		expect(turn.start).toBe(Date.parse("2026-10-10T10:05:00Z"));
		expect(turn.prompt).toBe("first\nsecond");
		expect(turn.items.map((item) => item.id)).toEqual(["t2", "t3"]);
		expect(turn.tools.map((item) => item.id)).toEqual(["t2", "t3"]);
		expect(turn.tokens).toBe(150);
	});

	test("a message still on its way shows none of the last turn's steps", () => {
		const turn = currentTurn(items, false);
		expect(turn.items).toEqual([]);
		expect(turn.tools).toEqual([]);
		expect(turn.start).toBeUndefined();
		expect(turn.tokens).toBe(0);
		expect(turn.id).not.toBe("u2");
	});

	test("Working that began after the last reply is a turn not recorded yet", () => {
		const replied = applyLines(items, [
			{
				type: "assistant",
				uuid: "a4",
				timestamp: "2026-10-10T10:06:00Z",
				message: { id: "m4", content: [{ type: "text", text: "Done." }] },
			},
		]);
		const at = Date.parse("2026-10-10T10:06:00Z");
		// Asked two weeks later from outside the view: no bubble, no row yet.
		expect(turnNotRecorded(replied, at + 14 * 86_400_000)).toBe(true);
		// The same turn, still working when the reply landed.
		expect(turnNotRecorded(replied, at - 60_000)).toBe(false);
		// Mid-turn, a command is the last thing written.
		expect(turnNotRecorded(items, at + 60_000)).toBe(false);
		expect(turnNotRecorded(replied, undefined)).toBe(false);
	});

	test("a message still on its way keeps the landed ones as the prompt on screen", () => {
		expect(currentTurn(items, false).prompt).toBe("first\nsecond");
	});

	test("an earlier prompt's tail left on screen is no step of Claude's", () => {
		const launch = `Fix the login bug.\n\n${"End an item with (you only) when you cannot do it yourself even once I say so - no access, or the rules forbid it. ".repeat(3)}`;
		const turnItems = applyLines(
			[],
			[
				{
					type: "user",
					uuid: "u1",
					timestamp: "2026-10-10T10:00:00Z",
					message: { content: launch },
				},
				{
					type: "user",
					uuid: "u2",
					timestamp: "2026-10-10T10:05:00Z",
					message: { content: "install it" },
				},
			],
		);
		// Rows as the screen wraps them, the head scrolled off.
		const row = {
			kind: "text" as const,
			text: "once I say so - no access, or the rules forbid it. End an item with (you only)\nwhen you cannot do it yourself",
		};
		const turn = currentTurn(turnItems, true);
		expect(unrecordedSteps([row], turn.onScreen, turn.prompt)).toEqual([]);
	});

	test("a message still on its way keeps the last turn's rows as the ones on screen", () => {
		expect(currentTurn(items, false).onScreen.map((item) => item.id)).toEqual([
			"t2",
			"t3",
		]);
		expect(currentTurn(items, true).onScreen.map((item) => item.id)).toEqual([
			"t2",
			"t3",
		]);
	});

	test("with no message of yours, the whole transcript is the turn", () => {
		const turn = currentTurn(
			items.filter((item) => item.kind !== "user"),
			true,
		);
		expect(turn.tools.map((item) => item.id)).toEqual(["t1", "t2", "t3"]);
		expect(turn.start).toBeUndefined();
		expect(turn.prompt).toBe("");
		expect(turn.id).toBe("");
	});
});

describe("ToolGroup", () => {
	const group = [
		{ kind: "tool", id: "t1", name: "Bash", input: {}, result: "ok" } as const,
	];

	const user = { kind: "user", id: "u1", text: "check it" } as const;
	const reply = (id: string) => ({ kind: "text", id, text: "Done." }) as const;
	const run = (id: string) => [
		{ kind: "tool", id, name: "Bash", input: {}, result: "ok" } as const,
	];

	test("a reply carries the run before it and the run after it", () => {
		const all = [user, run("t1"), reply("r1"), run("t2"), reply("r2")];
		expect(workedAround(all, 2)?.steps.map((item) => item.id)).toEqual([
			"t1",
			"t2",
		]);
		expect(workedAround(all, 4)).toBeUndefined();
		expect(hasReplyBeside(all, 1)).toBe(true);
		expect(hasReplyBeside(all, 3)).toBe(true);
	});

	test("a run that ended in an error marks the reply, whichever side it is on", () => {
		const failed = run("t1").map((item) => ({ ...item, isError: true }));
		expect(
			workedAround([user, failed, reply("r1"), run("t2")], 2)?.failed,
		).toBe(true);
		expect(
			workedAround([user, run("t1"), reply("r1"), run("t2")], 2)?.failed,
		).toBe(false);
	});

	test("a run with no reply beside it keeps its own row", () => {
		const all = [user, run("t1"), { ...user, id: "u2" }];
		expect(hasReplyBeside(all, 1)).toBe(false);
	});

	test("alone on its row, the toggle keeps the mark's height", () => {
		const html = renderToStaticMarkup(createElement(ToolGroup, { group }));
		expect(html).toContain("h-7 items-center");
		expect(html).not.toContain("flex-1");
	});
});

test("filedUnder: a session moved here is filed under its folder here, a host mirror is not", () => {
	const id = "b7645aeb";
	const moved = `/Users/dan/.claude/projects/-Users-dan-dev-odin/${id}.jsonl`;
	const mirror = `/Users/dan/.claude/projects/-home-odin-repos/${id}.jsonl`;
	expect(filedUnder(moved, "/Users/dan/dev/odin", id)).toBe(true);
	expect(filedUnder(mirror, "/Users/dan/dev/odin", id)).toBe(false);
	expect(filedUnder(moved, "/Users/dan/dev/odin-2", id)).toBe(false);
});

test("movedHere: a host mirror under the card's own host folder stays the host's", () => {
	const id = "c7b0bf62";
	const moved = `/Users/dan/.claude/projects/-Users-dan-dev-odin/${id}.jsonl`;
	const mirror = `/Users/dan/.claude/projects/-home-odin-repos/${id}.jsonl`;
	expect(movedHere(moved, "/Users/dan/dev/odin", "/home/odin/repos", id)).toBe(
		true,
	);
	expect(movedHere(mirror, "/home/odin/repos", "/home/odin/repos", id)).toBe(
		false,
	);
	expect(movedHere(mirror, "/Users/dan/dev/odin", "/home/odin/repos", id)).toBe(
		false,
	);
});

test("a Run button reads the note's first sentence, as plain text", () => {
	expect(
		commandLabel(
			"Check that the key works with a free **Ahrefs** call. It prints only the HTTP status, `200`:",
		),
	).toBe("Check that the key works with a free Ahrefs call");
	expect(commandLabel("A read-only preview:")).toBe("A read-only preview");
});

test("an earlier command no item asks for again is left out, not put at the foot", () => {
	const earlier = ["du -sh ~/Downloads", "curl -s https://api.example.com"];
	expect(
		earlierCommandHomes(
			earlier,
			[],
			[
				"Send the message from my last reply to support.",
				"Run the curl check from my earlier message.",
			],
		),
	).toEqual([1, 1]);
	expect(
		earlierCommandHomes(earlier, [], ["Send the message from my last reply."]),
	).toEqual([-2, -2]);
});

test("commands go under the item that runs them, not one that shares loose words", () => {
	const items = [
		"Run the three commands above to free about 11 GB (you only)",
		"Free about 17 GB more [photos | Claude app data | Ubuntu VM | Library caches] (you only)",
	];
	for (const command of [
		"cd ~/dev && du -shc acme/app-design-prototype/node_modules 2>/dev/null | tail -1",
		"cd ~/dev && rm -rf acme/app-design-prototype/node_modules",
		"df -h /System/Volumes/Data | tail -1",
	])
		expect(commandItem(command, items)).toBe(0);
});

test("a command goes under the item that points at its block, not one that shouts a word it has", () => {
	const command =
		"!local echo no | avdmanager create avd -n scan_test; adb shell input tap $XY # Scan QR code";
	const items = [
		"Press Run on the block above and paste back what it prints. It doesn't need you at the screen. [ran it]",
		'Pairing still needs you at the Mac: press Run on the pairing block from earlier (the one that starts with `screencapture`). If it still says "NO QR CODE", grant Screen Recording.',
	];
	expect(commandItem(command, items)).toBe(0);
	// With no item pointing at it, an item from earlier still doesn't take it.
	expect(
		commandItem(command, ["Watch CI on the PR.", items[1] as string]),
	).toBe(-1);
});

test("a Run label reads the sentence that points at the block over a first sentence of commentary", () => {
	expect(
		commandLabel(
			"That doesn't fully prove the fix, though. My tap had already started the download. To test the case that broke, the step below runs the app on a fresh emulator. It deletes it afterwards.",
		),
	).toBe(
		"To test the case that broke, the step below runs the app on a fresh emulator",
	);
});

test("a Run label keeps the underscores inside a word", () => {
	expect(
		commandLabel("Delete the old venv, node_modules and _build_ folders:"),
	).toBe("Delete the old venv, node_modules and build folders");
});

describe("editing and deleting what you sent", () => {
	const you = (uuid: string, parentUuid: string | null, content: string) => ({
		type: "user",
		uuid,
		parentUuid,
		timestamp: "2026-01-01T10:00:00Z",
		message: { content },
	});
	const reply = (uuid: string, text: string) => ({
		type: "assistant",
		uuid,
		message: { id: uuid, content: [{ type: "text", text }] },
	});
	const ids = (items: { id: string }[]) => items.map((item) => item.id);
	const chat = [
		you("u1", null, "start"),
		reply("a1", "started"),
		you("u2", "a1", "old words"),
		reply("a2", "old answer"),
		you("u3", "a2", "later"),
	];

	test("the message sent after a /rewind takes the place of the old one", () => {
		const items = applyLines(applyLines([], chat), [
			you("u4", "a1", "new words"),
			reply("a4", "new answer"),
		]);
		expect(ids(items)).toEqual(["u1", "a1:0", "u4", "a4:0"]);
	});

	test("the blocks of one message stay together", () => {
		const items = applyLines(
			[],
			[
				{
					...you("u1", "a0", ""),
					message: {
						content: [
							{ type: "text", text: "one" },
							{ type: "text", text: "two" },
						],
					},
				},
			],
		);
		expect(ids(items)).toEqual(["u1:0", "u1:1"]);
	});

	test("a deleted message goes with what followed it, not what comes next", () => {
		const items = applyLines([], chat);
		const deleted = { from: "u2", to: "u3" };
		expect(ids(withoutDeleted(items, deleted))).toEqual(["u1", "a1:0"]);
		const next = applyLines(items, [reply("a9", "after")]);
		expect(ids(withoutDeleted(next, deleted))).toEqual(["u1", "a1:0", "a9:0"]);
		expect(withoutDeleted(items, null)).toBe(items);
	});

	test("only messages /rewind can reach have the buttons", () => {
		const items = applyLines(applyLines([], chat), [
			you("c1", "u3", "/model opus"),
		]);
		expect([...rewindable(items)]).toEqual(["u2", "u3"]);
		const compacted = applyLines(items, [
			{ type: "system", subtype: "compact_boundary", uuid: "k1" },
			you("u5", "k1", "after it"),
		]);
		expect([...rewindable(compacted)]).toEqual(["u5"]);
	});
});

describe("modelAlias", () => {
	test("a reply's model id gives the picker's alias", () => {
		expect(modelAlias("claude-opus-5-5")).toBe("opus");
		expect(modelAlias("us.anthropic.claude-sonnet-5-5")).toBe("sonnet");
		expect(modelAlias("claude-fable-5-1")).toBe("fable");
		expect(modelAlias("Sonnet 5.5")).toBe("sonnet");
	});

	test("an id with no alias stays as it is", () => {
		expect(modelAlias("gpt-x")).toBe("gpt-x");
	});
});

describe("modelVersion", () => {
	test("names the version a model id stands for", () => {
		expect(modelVersion("claude-opus-5-5")).toBe("Opus 5.5");
		expect(modelVersion("us.anthropic.claude-sonnet-5-5-v1:0")).toBe(
			"Sonnet 5.5",
		);
		expect(modelVersion("claude-fable-5")).toBe("Fable 5");
		expect(modelVersion("claude-haiku-4-5-20251001")).toBe("Haiku 4.5");
		expect(modelVersion("claude-sonnet-4-20250514")).toBe("Sonnet 4");
	});

	test("an id without one has none", () => {
		expect(modelVersion("gpt-x")).toBeNull();
	});
});

describe("opensTerminalScreen - commands finished in Claude's terminal", () => {
	test("a bare /login or picker command opens a terminal screen", () => {
		expect(opensTerminalScreen("/login")).toBe(true);
		expect(opensTerminalScreen(" /model ")).toBe(true);
	});

	test("a command with arguments, or a message, writes to the transcript", () => {
		expect(opensTerminalScreen("/model opus")).toBe(false);
		expect(opensTerminalScreen("please /login")).toBe(false);
	});
});

describe("slackDraftText", () => {
	test("a saved Slack draft gives its text, other tools give none", () => {
		const draft = {
			kind: "tool",
			id: "t1",
			name: "mcp__plugin_slack_slack__slack_send_message_draft",
			input: { channel_id: "U1", message: " Hey, a question \n" },
		} as const;
		expect(slackDraftText(draft)).toBe("Hey, a question");
		expect(
			slackDraftText({ kind: "tool", id: "t2", name: "Bash", input: {} }),
		).toBeNull();
	});

	test("a draft Slack refused shows no card", () => {
		const probe = {
			kind: "tool",
			id: "t3",
			name: "mcp__claude_ai_Slack__slack_send_message_draft",
			input: { channel_id: "C1", message: "probe" },
		} as const;
		expect(
			slackDraftText({ ...probe, result: '{"error":"attached_draft_exists"}' }),
		).toBeNull();
		expect(
			slackDraftText({ ...probe, result: "failed", isError: true }),
		).toBeNull();
		expect(
			slackDraftText({ ...probe, result: '{"channel_link":"https://x"}' }),
		).toBe("probe");
	});
});

describe("withoutDraftCopies", () => {
	const draft = {
		kind: "tool",
		id: "t1",
		name: "mcp__claude_ai_Slack__slack_send_message_draft",
		input: { channel_id: "D1", message: "Skip the token part.  just push" },
	} as const;
	const reply = (id: string, text: string) =>
		({ kind: "text", id, text }) as const;
	const body =
		"Saved it:\n\n```text\nSkip the token part. just push\n```\n\nACTION ITEMS: none";

	test("drops the text block that repeats the turn's saved draft", () => {
		const out = withoutDraftCopies([draft, reply("r1", body)]);
		expect(out[1]).toEqual(reply("r1", "Saved it:\n\nACTION ITEMS: none"));
	});

	test("keeps the block with no saved draft, another text, or in another turn", () => {
		const other = reply("r2", body.replace("just push", "open a PR"));
		const items = [
			draft,
			other,
			{ kind: "user", id: "u1", text: "next" } as const,
			reply("r3", body),
		];
		const out = withoutDraftCopies(items);
		expect(out[1]).toBe(other);
		expect(out[3]).toBe(items[3]);
	});
});

describe("keepFolded", () => {
	test("folds a reply too tall for the view", () => {
		expect(keepFolded(null, true, "800x600")).toBe("800x600");
		expect(keepFolded(null, false, "800x600")).toBeNull();
	});

	test("stays folded when the fold itself makes the reply fit", () => {
		// Folded at 800x600, then measured as fitting at the same size:
		// unfolding here is what flickered.
		expect(keepFolded("800x600", false, "800x600")).toBe("800x600");
	});

	test("unfolds once a different view size fits the reply", () => {
		expect(keepFolded("800x600", false, "800x900")).toBeNull();
		expect(keepFolded("800x600", true, "800x500")).toBe("800x500");
	});
});

describe("ActionItemRow", () => {
	const row = (buttonColumn: boolean) =>
		renderToStaticMarkup(
			createElement(ActionItemRow, {
				item: "Merge PR #1622 (you only)",
				detail: null,
				number: 2,
				onDo: () => {},
				onDismiss: () => {},
				buttonColumn,
				settled: "MERGED",
			}),
		);

	test("with no button column, Merged goes under the text: a cell for it pushes the number, text and X over", () => {
		const html = row(false);
		expect(html.indexOf("2.")).toBeGreaterThan(-1);
		expect(html.indexOf("Merged")).toBeGreaterThan(html.indexOf("Merge PR"));
	});

	test("with a button column, Merged takes the button's place before the number", () => {
		const html = row(true);
		expect(html.indexOf("Merged")).toBeLessThan(html.indexOf("2."));
	});
});

describe("shrankBelow", () => {
	test("a file rewritten shorter than the read offset", () => {
		expect(shrankBelow("1700000000000:500", 900)).toBe(true);
	});
	test("a file that only grew, or no revision", () => {
		expect(shrankBelow("1700000000000:900", 900)).toBe(false);
		expect(shrankBelow("1700000000000:1200", 900)).toBe(false);
		expect(shrankBelow(undefined, 900)).toBe(false);
	});
});

describe("sitsInBox", () => {
	const box = (input: string) =>
		[
			"● Compacted while idle",
			"─".repeat(40),
			`❯ ${input}`,
			"─".repeat(40),
			"  ⏵⏵ bypass permissions on (shift+tab to cycle)",
		].join("\n");

	test("typed but not sent: the text is in Claude's box", () => {
		expect(sitsInBox(box("post it in #rnd"), "post it in #rnd")).toBe(true);
	});

	test("sent: the box is empty, the text only in the history above", () => {
		const screen = `❯ post it in #rnd\n${box("")}`;
		expect(sitsInBox(screen, "post it in #rnd")).toBe(false);
	});

	test("no box on screen", () => {
		expect(sitsInBox("Connecting to i-0abc...", "hi")).toBe(false);
	});
});

describe("cantReadSessionFolder", () => {
	test("matches Claude Code's startup error for a folder macOS blocks", () => {
		expect(
			cantReadSessionFolder(
				"Can't read the current directory (EPERM). Start Claude Code from a different directory.",
			),
		).toBe(true);
		expect(
			cantReadSessionFolder("Can't read the current directory (EACCES)."),
		).toBe(true);
	});
	test("ignores other output", () => {
		expect(cantReadSessionFolder("Not logged in · Please run /login")).toBe(
			false,
		);
		expect(cantReadSessionFolder("rm: EPERM: operation not permitted")).toBe(
			false,
		);
	});
});

describe("latestView", () => {
	test("is the last !view block and when its reply came", () => {
		const text = (id: string, body: string, at?: number) =>
			({ kind: "text", id, text: body, at }) as const;
		expect(
			latestView([
				text("a", "```\n!view 5901 old\n```", 1),
				text("b", "```\n!view 5902 new\n```", 2),
				text("c", "No screen here.", 3),
			]),
		).toEqual({ screen: { port: 5902, password: "new" }, at: 2 });
		expect(latestView([text("a", "```\n!git status\n```", 1)])).toBeNull();
	});
});

describe("needsClaudeLogin", () => {
	test("a missing or expired Claude sign-in, not an API error", () => {
		expect(needsClaudeLogin("Not logged in · Please run /login")).toBe(true);
		for (const text of [
			"Login expired · Please run /login",
			// Newer Claude Code: no /login in it, so the chat showed no button.
			"Login expired · Sign in again to continue",
			"Your login expired. Sign in again to continue.",
			"Authentication required · Sign in again to continue",
			"Login reached its time limit · Please run /login",
			"Failed to authenticate: this login reached its time limit · Sign in again to continue",
			"Failed to authenticate: OAuth session expired and could not be refreshed",
			"OAuth token revoked · Please run /login",
			"Please run /login · API Error: 401 Invalid authentication credentials",
		])
			expect([text, needsClaudeLogin(text)]).toEqual([text, true]);
		for (const text of [
			"Your login expired yesterday, so I used the saved token.",
			"The page says: Login expired. Sign in again to continue.",
			"Authentication required for this endpoint; I added a header.",
		])
			expect([text, needsClaudeLogin(text)]).toEqual([text, false]);
		expect(
			needsClaudeLogin(
				"Please run /login · API Error: 403 Attention Required!",
			),
		).toBe(false);
	});
});

describe("startsTurn", () => {
	const sent = { text: "fix the tests", at: 5_000 };
	test("a message sent since the last status change is working at once", () => {
		expect(startsTurn(sent, 1_000, 5_001)).toBe(true);
		expect(startsTurn(sent, undefined, 5_001)).toBe(true);
	});
	test("the hooks have the word once they speak, and it gives up without them", () => {
		expect(startsTurn(sent, 6_000, 6_001)).toBe(false);
		expect(startsTurn(sent, 1_000, 15_000)).toBe(false);
	});
	test("a command that may run no turn doesn't count", () => {
		expect(startsTurn({ ...sent, text: "/clear" }, 0, 5_001)).toBe(false);
		expect(startsTurn({ ...sent, text: "!ls" }, 0, 5_001)).toBe(false);
	});
});
