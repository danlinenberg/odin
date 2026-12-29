import { describe, expect, it } from "bun:test";
import type { Pane } from "shared/tabs-types";
import type { AllItem } from "../all/all-items";
import {
	duplicateOf,
	type LedgerRow,
	liveRows,
	ownTaskRows,
	threadKeys,
	waitingRepeats,
} from "./duplicates";

function item(
	source: AllItem["source"],
	key: string,
	title: string,
	extra: Partial<AllItem> = {},
): AllItem {
	return {
		key,
		source,
		to: "/all" as AllItem["to"],
		title,
		url: null,
		person: null,
		status: null,
		context: null,
		priority: null,
		urgency: null,
		at: 0,
		createdAt: 0,
		dueDate: null,
		mention: null,
		ask: { kind: "own", at: 0 },
		body: null,
		details: [],
		launch: { key, title, description: null, contact: null, brief: "" },
		...extra,
	};
}

const slackPing: LedgerRow = {
	source: "reactions",
	externalId: "C0B910ZR3RB:1791112730.416039",
	title: "CS request: Revert fine-tune for purchased profile",
	startedAt: 1,
};
const jiraRun: LedgerRow = {
	source: "jira",
	externalId: "CRR-919",
	title: "CRR-919: CS request: Revert fine-tune for purchased profile",
	startedAt: 1,
};

describe("duplicateOf", () => {
	it("matches my task, made from a thread, to the session the host ran on that message", () => {
		const hostPick: LedgerRow = {
			source: "reactions",
			externalId: "C0CN5EMAYRJ:1796051067.055409",
			title: "can you check the export job?",
			startedAt: 1,
		};
		const notes =
			"This task comes from a Slack thread: https://imagenai.slack.com/archives/C0CN5EMAYRJ/p1796051067055409\n\nSee also ACME-7.";
		const task = item("Tasks", "task:t1", "Check the export job", {
			body: notes,
			launch: {
				key: "t1",
				title: "Check the export job",
				description: notes,
				contact: null,
				brief: notes,
			},
		});
		expect(duplicateOf(task, [hostPick])).toBe(hostPick);
		// Only the thread link counts in my notes, not a ticket named in passing.
		const other: LedgerRow = { ...jiraRun, externalId: "ACME-7", title: "x" };
		expect(duplicateOf(task, [other])).toBeNull();
		// Another thread in the same channel is not it.
		expect(
			duplicateOf(task, [
				{ ...hostPick, externalId: "C0CN5EMAYRJ:1796051099.000100" },
			]),
		).toBeNull();
	});

	it("reads a reply's link as the reply and its thread", () => {
		expect(
			threadKeys(
				"https://x.slack.com/archives/C1/p1795628999000100?thread_ts=1795628465.453299&cid=C1",
			),
		).toEqual(["slack:C1:1795628999.000100", "slack:C1:1795628465.453299"]);
		expect(threadKeys("no link", null)).toEqual([]);
	});

	it("matches a Slack row to a task made from its thread link", () => {
		const task: LedgerRow = {
			source: "tasks",
			externalId: "b8bc713e",
			title:
				"https://imagenai.slack.com/archives/C0BEXCP4P7H/p1795628465453299",
			startedAt: 1,
		};
		const slack = item(
			"Slack",
			"C0BEXCP4P7H:1795628465.453299",
			"Setting position first draft",
		);
		expect(duplicateOf(slack, [task])).toBe(task);
		const reply = item("Slack", "C0BEXCP4P7H:1795628999.000100", "thoughts?", {
			url: "https://imagenai.slack.com/archives/C0BEXCP4P7H/p1795628999000100?thread_ts=1795628465.453299&cid=C0BEXCP4P7H",
		});
		expect(duplicateOf(reply, [task])).toBe(task);
		const other = item("Slack", "C0BEXCP4P7H:1795620000.000001", "another ask");
		expect(duplicateOf(other, [task])).toBeNull();
	});

	it("matches a Jira row to the Slack ping already worked, by title", () => {
		const jira = item(
			"Jira",
			"CRR-919",
			"CRR-919: CS request: Revert fine-tune for purchased profile",
		);
		expect(duplicateOf(jira, [slackPing])).toBe(slackPing);
	});

	it("matches a Slack row linking a ticket already worked, by key", () => {
		const slack = item("Slack", "C1:2", "can you prioritize this?", {
			body: "<https://acme.atlassian.net/browse/CRR-919|CS request> followed up again",
		});
		expect(duplicateOf(slack, [jiraRun])).toBe(jiraRun);
	});

	it("ignores tickets a Jira description only cites", () => {
		const jira = item("Jira", "CRR-950", "CRR-950: Restore a lost preset", {
			body: "Same fix as CRR-919",
		});
		expect(duplicateOf(jira, [jiraRun])).toBeNull();
	});

	it("ignores short or script-only titles that collide by accident", () => {
		const short = item("Slack", "C1:3", "Report issue");
		expect(
			duplicateOf(short, [{ ...slackPing, title: "report issue" }]),
		).toBeNull();
		const hebrew = item("Slack", "C1:4", "אפשר לבדוק את זה בבקשה היום?");
		expect(duplicateOf(hebrew, [{ ...slackPing, title: "שלום" }])).toBeNull();
	});

	it("matches a Sentry DM to the channel alert a live session is on", () => {
		// The same issue, alerted in a channel and DMed a minute later: the
		// titles differ, only the issue id in the link is shared.
		const channel = {
			type: "terminal",
			id: "p1",
			name: "Claude",
			odinSource: "reactions",
			odinPageId: "C03RZFXG2FQ:1793012184.474519",
			odinTaskTitle: "Fix should_display_on_shop crash in sell_profile",
			odinBrief:
				"AttributeError (https://acme.sentry.io/issues/7812764568/?referrer=slack&environment=prod)",
		} as Pane;
		const dm = item(
			"Slack",
			"D099FEA5JKZ:1793012236.845379",
			"[web-server] AttributeError: 'NoneType' object has no attribute",
			{
				body: "Alert triggered\nAttributeError (https://acme.sentry.io/issues/7812764568/?referrer=issue_alert-slack)",
			},
		);
		const [live] = liveRows([channel], 1);
		expect(duplicateOf(dm, [live])).toBe(live);
		// Another Sentry issue is not the same ask.
		const other = item("Slack", "D1:2", "KeyError somewhere else entirely", {
			body: "https://acme.sentry.io/issues/7812764999/",
		});
		expect(duplicateOf(other, [live])).toBeNull();
		// A finished session no longer counts.
		expect(liveRows([{ ...channel, completed: true }], 1)).toEqual([]);
		// A grouped session's brief names its siblings' work on purpose.
		const [grouped] = liveRows(
			[{ ...channel, odinGroup: { name: "G", color: "blue" } }],
			1,
		);
		expect(duplicateOf(dm, [grouped])).toBeNull();
	});

	it("a session on my own task makes the ticket it names a duplicate", () => {
		const [live] = liveRows(
			[
				{
					type: "terminal",
					id: "pane-7",
					name: "pane",
					odinTaskTitle: "ACME-12: Delete button for notes",
					odinBrief: "Drive https://acme.atlassian.net/browse/ACME-12 to done.",
				} as Pane,
			],
			1,
		);
		const jira = item(
			"Jira",
			"jira:ACME-12",
			"ACME-12: CS request: Delete button for notes",
		);
		expect(duplicateOf(jira, [live])).toBe(live);
	});
});

describe("duplicateOf: my own task typed twice", () => {
	const first = {
		id: "t1",
		title: "When switching from list view / today view, dont split screen.",
		createdAt: 100,
	};
	const second = {
		id: "t2",
		title: "switching to list/kanban view from today should not split screen",
		createdAt: 200,
	};
	const rows = ownTaskRows([first, second]);
	const asItem = (task: typeof first) =>
		item("Tasks", `task:${task.id}`, task.title, {
			createdAt: task.createdAt,
			launch: {
				key: task.id,
				title: task.title,
				description: null,
				contact: null,
				brief: "",
			},
		});

	it("marks the later one, reworded, as a duplicate of the first", () => {
		expect(duplicateOf(asItem(second), rows)?.externalId).toBe("t1");
	});

	it("leaves the first one alone", () => {
		expect(duplicateOf(asItem(first), rows)).toBeNull();
	});

	it("doesn't match two tasks that only share a few words", () => {
		const other = {
			id: "t3",
			title: "switching profiles should keep the list view filter",
			createdAt: 300,
		};
		expect(duplicateOf(asItem(other), rows)).toBeNull();
	});
});

describe("waitingRepeats (Next in line's Merge suggestion)", () => {
	const ticket = item(
		"Jira",
		"ACME-12",
		"ACME-12: Export fails on large files",
		{
			createdAt: 1,
		},
	);
	const ping = item("Slack", "C0123:1795628465.453299", "can you look?", {
		createdAt: 2,
		body: "see ACME-12",
	});

	it("points the later task at the older one, across feeds", () => {
		const repeats = waitingRepeats([ping, ticket]);
		expect([...repeats].map(([key, to]) => [key, to.key])).toEqual([
			[ping.key, ticket.key],
		]);
	});

	it("leaves unrelated tasks alone", () => {
		const other = item("Jira", "ACME-13", "ACME-13: Login page is slow today", {
			createdAt: 3,
		});
		expect(waitingRepeats([ticket, other]).size).toBe(0);
	});

	it("stops marking a task as a repeat of one merged into it", () => {
		const old = {
			id: "t1",
			title: "export fails on large files",
			createdAt: 0,
		};
		const task = item("Tasks", "t1", old.title);
		expect(duplicateOf(ticket, ownTaskRows([old]))?.externalId).toBe("t1");
		expect(
			duplicateOf({ ...ticket, also: [task] }, ownTaskRows([old])),
		).toBeNull();
	});
});
