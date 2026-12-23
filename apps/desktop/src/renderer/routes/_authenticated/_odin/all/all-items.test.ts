import { expect, test } from "bun:test";
import {
	type AllItem,
	allItems,
	bandOf,
	briefPaneOn,
	livePanesOn,
	matchesStatus,
	paneMatchRule,
	paneWorksOn,
	plainText,
	previewPastTitle,
	rowFinishedWith,
	rowOfPane,
	todoPanesOn,
	upcomingMeetings,
	urgencyOf,
} from "./all-items";

const iso = (day: number) => new Date(Date.UTC(2026, 0, day)).toISOString();

const feeds = {
	tasks: [
		{
			id: "t1",
			title: "Write the thing",
			notes: "the notes",
			createdAt: Date.UTC(2026, 0, 3),
		},
	],
	slack: [
		{
			id: "s1",
			title: "can you look at this",
			text: "can you look at this\nwhen you get a sec",
			status: "Not started",
			permalink: "https://slack/1",
			channelName: "#eng",
			authorName: "Ada",
			postedAt: iso(5),
		},
		{
			id: "s2",
			title: "already on it",
			text: "already on it",
			status: "In progress",
			permalink: "https://slack/2",
			channelName: "#eng",
			authorName: "Ada",
			postedAt: iso(6),
		},
	],
	jira: [
		{
			key: "BUGT-1",
			title: "It breaks",
			url: "https://jira/BUGT-1",
			project: "BUGT",
			status: "Open",
			priority: "Highest",
			reporter: "Grace",
			updated: iso(4),
		},
	],
	pulls: [
		{
			id: 101,
			url: "https://gh/1",
			title: "Fix it",
			repo: "odin",
			number: 7,
			author: "ada",
			kind: "review" as const,
			updated: iso(2),
		},
		{
			id: 102,
			url: "https://gh/2",
			title: "Bump lockfile",
			repo: "odin",
			number: 8,
			author: "renovate[bot]",
			kind: "mine" as const,
			updated: iso(9),
		},
		{
			id: 103,
			url: "https://gh/3",
			title: "My own change",
			repo: "odin",
			number: 9,
			author: "dan",
			kind: "mine" as const,
			updated: iso(1),
		},
	],
	notion: [
		{
			pageId: "n1",
			title: "Q1 plan",
			pageUrl: "https://notion/1",
			status: "In progress",
			assignee: "Dan",
			priority: "P1",
			fields: { Priority: "P1" },
			updatedAt: iso(1),
			date: null,
		},
	],
};

test("every source in one list, newest first", () => {
	expect(allItems(feeds).map((item) => [item.source, item.title])).toEqual([
		["Slack", "can you look at this"],
		["Jira", "BUGT-1: It breaks"],
		["Tasks", "Write the thing"],
		["GitHub", "odin#7: Fix it"],
		["Notion", "Q1 plan"],
	]);
});

test("holds what the tab badges claim - no started Slack, no bots", () => {
	const titles = allItems(feeds).map((item) => item.title);
	expect(titles).not.toContain("already on it");
	expect(titles).not.toContain("odin#8: Bump lockfile");
});

test("PRs you opened aren't tasks - they stay on the PRs tab", () => {
	const titles = allItems(feeds).map((item) => item.title);
	expect(titles).not.toContain("odin#9: My own change");
});

test("my own tasks carry a priority and no upstream link", () => {
	const task = allItems(feeds).find((item) => item.source === "Tasks");
	// Nothing typed means Medium, same as the list it came from.
	expect(task?.priority).toBe("Medium");
	expect(task?.url).toBeNull();
	expect(task?.to).toBe("/my-tasks");
});

test("a row carries its source's who / where / how it stands", () => {
	const by = (source: string) =>
		allItems(feeds).find((item) => item.source === source);
	expect([by("Jira")?.person, by("Jira")?.status, by("Jira")?.context]).toEqual(
		["Grace", "Open", "BUGT"],
	);
	// Slack has no status of its own, and its channel reads as a channel.
	expect([
		by("Slack")?.person,
		by("Slack")?.status,
		by("Slack")?.context,
	]).toEqual(["Ada", null, "#eng"]);
	// Whatever the source calls the level, in its own words.
	expect([by("Jira")?.priority, by("Notion")?.priority]).toEqual([
		"Highest",
		"P1",
	]);
	// PRs have no scale of their own to report; a Slack ask is always High.
	expect([by("Slack")?.priority, by("GitHub")?.priority]).toEqual([
		"High",
		null,
	]);
	// The column is for the repo, not the org every repo shares.
	const orged = allItems({
		...feeds,
		pulls: [{ ...feeds.pulls[0], repo: "acme/odin" }],
	});
	expect(orged.find((item) => item.url === "https://gh/1")?.context).toBe(
		"odin",
	);
});

test("an undated row sinks instead of sorting as 1970", () => {
	const undated = { ...feeds.jira[0], key: "BUGT-2", updated: null };
	const items = allItems({ ...feeds, jira: [undated] });
	expect(items.at(-1)?.source).toBe("Jira");
});

test("a row carries what it takes to start a session, without its feed", () => {
	const by = (source: string) =>
		allItems(feeds).find((item) => item.source === source)?.launch;
	// The upstream id, so the work ledger and the feed agree on what was started.
	expect([by("Slack")?.key, by("Jira")?.key, by("GitHub")?.key]).toEqual([
		"s1",
		"BUGT-1",
		"https://gh/1",
	]);
	// The board groups by source; my own tasks aren't anyone's delegated work.
	expect([by("Jira")?.source, by("Tasks")?.source]).toEqual([
		"jira",
		undefined,
	]);
	// Slack and Notion rows carry the page a running pane is matched back to.
	expect([by("Slack")?.pageId, by("Notion")?.pageId]).toEqual(["s1", "n1"]);
	// The same prompt the feed itself would have launched with.
	expect(by("Jira")?.description).toContain("Jira issue BUGT-1");
	expect(by("Slack")?.description).toContain("https://slack/1");
	expect(by("Slack")?.description).toContain("when you get a sec");
	expect(by("GitHub")?.description).toContain("Review this pull request");
	expect(by("Notion")?.description).toContain("- Priority: P1");
	expect(by("Tasks")?.description).toBe("the notes");
});

test("priority reads the same across sources, whatever they call it", () => {
	const by = (source: string) =>
		allItems(feeds).find((item) => item.source === source);
	// Jira's Highest, Notion's P1 and my own High are one filter's "high".
	expect([by("Jira")?.urgency, by("Notion")?.urgency]).toEqual([
		"high",
		"high",
	]);
	expect(by("Tasks")?.urgency).toBe("medium");
	// Sources with no scale stay unrated rather than guessing a middle.
	expect(by("GitHub")?.urgency).toBeNull();
	expect(["Lowest", "P3", "Trivial"].map(urgencyOf)).toEqual([
		"low",
		"low",
		"low",
	]);
	// "Highest" must not read as low just because it contains no word boundary
	// help, and a free-text level nobody rated stays null.
	expect([urgencyOf("Highest"), urgencyOf("someday"), urgencyOf(null)]).toEqual(
		["high", null, null],
	);
});

test("a PR hides under the same key its own feed hides it with", () => {
	const pr = allItems(feeds).find((item) => item.source === "GitHub");
	expect(pr?.key).toBe("pr:101");
});

test("a Jira mention row keeps the comment that put it there", () => {
	const mention = { author: "Tamir", text: "@Dan any ETA?" };
	const items = allItems({ ...feeds, jira: [{ ...feeds.jira[0], mention }] });
	expect(items.find((item) => item.source === "Jira")?.mention).toEqual(
		mention,
	);
	expect(allItems(feeds).every((item) => item.mention === null)).toBe(true);
});

test("Slack reactions and Jira mentions are High, whatever the ticket says", () => {
	const mention = { author: "Tamir", text: "@Dan any ETA?" };
	const items = allItems({
		...feeds,
		jira: [{ ...feeds.jira[0], priority: "Low", mention }],
	});
	for (const source of ["Slack", "Jira"])
		expect(items.find((item) => item.source === source)).toMatchObject({
			priority: "High",
			urgency: "high",
		});
});

test("tickets I only filed stay on the Jira tab", () => {
	const filed = { ...feeds.jira[0], key: "BUGT-3", role: "reported" };
	const items = allItems({ ...feeds, jira: [filed] });
	expect(items.some((item) => item.source === "Jira")).toBe(false);
});

test("everything keeps what All leaves out, for Search all", () => {
	const filed = { ...feeds.jira[0], key: "BUGT-3", role: "reported" };
	const items = allItems(
		{ ...feeds, jira: [...feeds.jira, filed] },
		{ everything: true },
	);
	const titles = items.map((item) => item.title);
	expect(titles).toContain("already on it");
	expect(titles).toContain("odin#8: Bump lockfile");
	expect(titles).toContain("odin#9: My own change");
	expect(titles).toContain("BUGT-3: It breaks");
	// A started Slack row says so; an un-started one stays blank, as in All.
	expect(items.find((item) => item.key === "slack:s2")?.status).toBe(
		"In progress",
	);
	expect(items.find((item) => item.key === "slack:s1")?.status).toBeNull();
});

test("a Slack row is created when it was queued, not when it was posted", () => {
	const queued = Date.UTC(2026, 0, 9);
	const [row] = allItems({
		...feeds,
		tasks: [],
		jira: [],
		pulls: [],
		notion: [],
		slack: [{ ...feeds.slack[0], firstSeenAt: queued }],
	});
	expect(row?.at).toBe(Date.parse(iso(5)));
	expect(row?.createdAt).toBe(queued);
});

test("the status picker shows only one status, or hides one", () => {
	const rows = allItems(feeds);
	const jira = rows.filter((item) => item.source === "Jira");
	const status = jira[0]?.status ?? "";
	expect(rows.filter((item) => matchesStatus(item, `only:${status}`))).toEqual(
		jira,
	);
	expect(
		rows.filter((item) => matchesStatus(item, `hide:${status}`)),
	).not.toContainEqual(jira[0]);
	// Rows with no status are their own option, not dropped by every pick.
	expect(rows.some((item) => matchesStatus(item, "only:No status"))).toBe(true);
	expect(rows.every((item) => matchesStatus(item, ""))).toBe(true);
});

const HOUR = 3_600_000;

test("bands: due wins, a fresh ask is Now, older asks and reviews Today, the rest Later", () => {
	const now = Date.UTC(2026, 0, 10, 12);
	const ask = (kind: AllItem["ask"]["kind"], hoursAgo: number) => ({
		ask: { kind, at: now - hoursAgo * HOUR },
		urgency: null,
		source: "Slack" as const,
	});
	expect(bandOf(ask("asked", 1), false, now)).toBe("now");
	expect(bandOf(ask("asked", 5), false, now)).toBe("today");
	expect(bandOf(ask("mentioned", 3), false, now)).toBe("now");
	expect(bandOf(ask("review", 30), false, now)).toBe("today");
	expect(bandOf(ask("assigned", 1), false, now)).toBe("later");
	expect(bandOf({ ...ask("assigned", 1), urgency: "high" }, false, now)).toBe(
		"today",
	);
	expect(bandOf(ask("assigned", 1), true, now)).toBe("now");
	expect(bandOf(ask("asked", 1), false, now, true)).toBe("later");
	// A task you just wrote shows at the top, not under every feed's rows.
	const mine = (hoursAgo: number, urgency: "medium" | "low") => ({
		...ask("own", hoursAgo),
		source: "Tasks" as const,
		urgency,
	});
	expect(bandOf(mine(0, "medium"), false, now)).toBe("now");
	expect(bandOf(mine(5, "medium"), false, now)).toBe("today");
	expect(bandOf(mine(0, "low"), false, now)).toBe("later");
	expect(bandOf({ ...mine(0, "medium"), source: "GitHub" }, false, now)).toBe(
		"later",
	);
});

test("every source records what it asks of you", () => {
	const by = (source: string) =>
		allItems(feeds).find((item) => item.source === source);
	expect(by("Slack")?.ask.kind).toBe("asked");
	expect(by("GitHub")?.ask.kind).toBe("review");
	expect(by("Jira")?.ask.kind).toBe("assigned");
	expect(by("Tasks")?.ask.kind).toBe("own");
	expect(by("Notion")?.ask.kind).toBe("assigned");
	const mention = { ...feeds.notion[0], status: "Mentioned" };
	expect(
		allItems({ ...feeds, notion: [mention] }).find(
			(item) => item.source === "Notion",
		)?.ask.kind,
	).toBe("mentioned");
});

test("a body preview drops markdown marks", () => {
	expect(
		plainText(
			"## What\n- **Prod import** blocks `FeatureFlag` [docs](https://x)\n```ts\ncode\n```",
		),
	).toBe("What Prod import blocks FeatureFlag docs");
});

test("previewPastTitle drops the title the body opens with", () => {
	expect(
		previewPastTitle("Can you update?", "Can you update? The doc is stale"),
	).toBe("The doc is stale");
	expect(previewPastTitle("_Heads up_", "Heads up")).toBe("");
	expect(
		previewPastTitle("a long first li…", "a long first line goes on"),
	).toBe("…ne goes on");
	expect(previewPastTitle("Bug in export", "Someone: fix it")).toBe(
		"Someone: fix it",
	);
});

const meeting = {
	id: "standup@google.com@2026-10-21T07:00:00.000Z",
	title: "Standup",
	start: "2026-10-21T07:00:00.000Z",
	end: "2026-10-21T07:30:00.000Z",
	organizer: "Olivia Park",
	attendees: ["Olivia Park", "Shahar", "Nati", "Sasha"],
	location: null,
	joinUrl: "https://meet.google.com/abc-defg-hij",
	description: "Agenda: Q4 plan",
	recurring: true,
};

test("a meeting is a task to prepare for, due the day it happens, that joins the call", () => {
	const [item] = allItems({
		tasks: [],
		slack: [],
		jira: [],
		pulls: [],
		notion: [],
		meetings: [meeting],
	});
	const start = new Date(meeting.start);
	const day = [
		start.getFullYear(),
		String(start.getMonth() + 1).padStart(2, "0"),
		String(start.getDate()).padStart(2, "0"),
	].join("-");
	expect(item).toMatchObject({
		key: `meeting:${meeting.id}`,
		source: "Calendar",
		to: "/calendar",
		title: "Standup",
		url: meeting.joinUrl,
		person: "Olivia Park",
		dueDate: day,
		ask: { kind: "meeting", at: start.getTime() },
	});
	expect(item.body).toContain("with Olivia Park, Shahar, Nati +1");
	expect(item.body).toContain("Agenda: Q4 plan");
	expect(item.launch.description).toContain(
		"Prepare for this meeting: Standup",
	);
	expect(item.launch.description).toContain(
		"Attendees: Olivia Park, Shahar, Nati, Sasha",
	);
	// Due today, so it sits in Now.
	expect(bandOf(item, true, start.getTime() - 3_600_000)).toBe("now");
});

test("a meeting leaves the list once it ends", () => {
	const end = Date.parse(meeting.end);
	expect(upcomingMeetings([meeting], end - 1)).toHaveLength(1);
	expect(upcomingMeetings([meeting], end)).toHaveLength(0);
});

test("a task's session is found by its pane id when the names differ", () => {
	const [task] = allItems({
		tasks: [
			{
				id: "t9",
				title: "ship-status",
				notes: "",
				createdAt: 1,
				paneId: "pane-9",
				paneIds: ["pane-9"],
			},
		],
		slack: [],
		jira: [],
		pulls: [],
		notion: [],
	});
	if (!task) throw new Error("no row");
	expect(task.paneIds).toEqual(["pane-9"]);
	// New Task named it "/ship-status"; the task's title has no slash.
	expect(
		paneWorksOn({ id: "pane-9", odinTaskTitle: "/ship-status" }, task),
	).toBe(true);
	expect(
		paneWorksOn({ id: "pane-1", odinTaskTitle: "/ship-status" }, task),
	).toBe(false);
	// The name still links a session started from the row itself.
	expect(
		paneWorksOn({ id: "pane-2", odinTaskTitle: "ship-status" }, task),
	).toBe(true);
	// Open on board logs which rule matched.
	expect(paneMatchRule({ id: "pane-9" }, task)).toBe("paneIds");
	expect(
		paneMatchRule({ id: "pane-2", odinTaskTitle: "ship-status" }, task),
	).toBe("title");
	expect(paneMatchRule({ id: "pane-1" }, task)).toBeNull();
});

test("one task, many sessions: newest first, and Done waits for the last", () => {
	const [task] = allItems({
		tasks: [{ id: "t1", title: "Write the thing", notes: "", createdAt: 1 }],
		slack: [],
		jira: [],
		pulls: [],
		notion: [],
	});
	if (!task) throw new Error("no row");
	const older = { id: "pane-1000-a", odinTaskTitle: "Write the thing" };
	const newer = { id: "pane-2000-b", odinTaskTitle: "Write the thing" };
	const ended = {
		id: "pane-3000-c",
		odinTaskTitle: "Write the thing",
		completed: true,
	};
	const other = { id: "pane-4000-d", odinTaskTitle: "Something else" };
	const panes = [older, newer, ended, other];
	expect(livePanesOn(panes, task).map((pane) => pane.id)).toEqual([
		"pane-2000-b",
		"pane-1000-a",
	]);
	// Done on one leaves the task open while the other is still going.
	expect(rowFinishedWith(panes, older.id, task, [task])).toBe(false);
	// Done on the last one open finishes it.
	expect(rowFinishedWith([older, ended, other], older.id, task, [task])).toBe(
		true,
	);
});

test("tasks with the same title: Done on a session finishes its own task", () => {
	const twin = (id: string, paneId: string) => ({
		id,
		title: "Test",
		notes: "",
		createdAt: 1,
		paneId,
		paneIds: [paneId],
	});
	const rows = allItems({
		tasks: [twin("a", "pane-1000-a"), twin("b", "pane-2000-b")],
		slack: [],
		jira: [],
		pulls: [],
		notion: [],
	});
	const paneA = { id: "pane-1000-a", odinTaskTitle: "Test" };
	const paneB = { id: "pane-2000-b", odinTaskTitle: "Test" };
	const row = rowOfPane(rows, paneB);
	if (!row) throw new Error("no row");
	expect(row.key).toBe("task:b");
	// The other task's session is still open, and doesn't hold this one up.
	expect(rowFinishedWith([paneA, paneB], paneB.id, row, rows)).toBe(true);
	// A second session named the same that no task claims still does.
	const loose = { id: "pane-3000-c", odinTaskTitle: "Test" };
	expect(rowFinishedWith([paneB, loose], paneB.id, row, rows)).toBe(false);
});

test("a task's session to-dos: sessions with to-dos, newest first, finished ones too", () => {
	const [task] = allItems({
		tasks: [{ id: "t1", title: "Write the thing", notes: "", createdAt: 1 }],
		slack: [],
		jira: [],
		pulls: [],
		notion: [],
	});
	if (!task) throw new Error("no row");
	const older = { id: "pane-1000-a", odinTaskTitle: "Write the thing" };
	const empty = { id: "pane-1500-e", odinTaskTitle: "Write the thing" };
	const ended = {
		id: "pane-3000-c",
		odinTaskTitle: "Write the thing",
		completed: true,
	};
	const other = { id: "pane-4000-d", odinTaskTitle: "Something else" };
	const todo = [{ text: "ask about the tests" }];
	const todos = {
		[older.id]: todo,
		[empty.id]: [],
		[ended.id]: todo,
		[other.id]: todo,
	};
	expect(
		todoPanesOn([older, empty, ended, other], task, todos).map((p) => p.id),
	).toEqual(["pane-3000-c", "pane-1000-a"]);
	expect(todoPanesOn([older], task, {})).toEqual([]);
});

test("two Slack messages with the same text: each row only gets its own session", () => {
	const msg = (id: string, day: number) => ({
		id,
		title: "Build passed",
		text: "Build passed",
		status: "Not started",
		permalink: `https://slack/${id}`,
		channelName: "#ci",
		authorName: "ci-bot",
		postedAt: iso(day),
	});
	const rows = allItems({
		tasks: [],
		slack: [msg("a", 1), msg("b", 2)],
		jira: [],
		pulls: [],
		notion: [],
	});
	const a = rows.find((row) => row.key === "slack:a");
	const b = rows.find((row) => row.key === "slack:b");
	if (!a || !b) throw new Error("no rows");
	const pane = {
		id: "pane-1000-a",
		odinPageId: "a",
		odinSource: "reactions",
		odinTaskTitle: "Build passed",
		odinBrief: "Build passed",
	};
	expect(paneWorksOn(pane, a)).toBe(true);
	expect(paneWorksOn(pane, b)).toBe(false);
	// A session from the message's Notion mirror still links by its brief.
	expect(
		paneWorksOn({ ...pane, odinPageId: "n1", odinSource: "notion" }, b),
	).toBe(true);
});

test("briefPaneOn: this meeting's own session, not last week's on the same title", () => {
	const meeting = (id: string, day: number) => ({
		id,
		title: "Weekly sync",
		start: iso(day),
		end: iso(day),
		organizer: null,
		attendees: [],
		location: null,
		joinUrl: null,
		description: null,
		recurring: true,
	});
	const [last, next] = allItems({
		tasks: [],
		slack: [],
		jira: [],
		pulls: [],
		notion: [],
		meetings: [meeting("m@1", 1), meeting("m@8", 8)],
	}).sort((a, b) => a.at - b.at);
	if (!last || !next) throw new Error("no rows");
	const panes = [
		{
			id: "pane-1000-a",
			odinTaskTitle: "Weekly sync",
			odinBrief: last.launch.brief,
		},
		{
			id: "pane-2000-b",
			odinTaskTitle: "Weekly sync",
			odinBrief: next.launch.brief,
		},
		{
			id: "pane-3000-c",
			odinTaskTitle: "Weekly sync",
			odinBrief: next.launch.brief,
		},
	];
	expect(briefPaneOn(panes, next)?.id).toBe("pane-3000-c");
	expect(briefPaneOn(panes.slice(0, 1), next)).toBeUndefined();
});
