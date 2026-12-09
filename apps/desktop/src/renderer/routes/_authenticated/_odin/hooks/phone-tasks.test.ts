import { expect, test } from "bun:test";
import type { AllItem } from "../all/all-items";
import { phoneSourceRow, phoneSourceTasks } from "./phone-tasks";
import { lookFetches } from "./useOdinFeeds";

const row = (key: string, source: AllItem["source"], body: string | null) =>
	({ key, source, title: `Title of ${key}`, body }) as AllItem;

const waiting = [
	row("task:1", "Tasks", "my own"),
	row("slack:C0123-1700000000.000100", "Slack", "Can you look at the build?"),
	row("jira:ACME-7", "Jira", null),
];

test("the phone lists the queued Slack message and the ticket, not my own tasks twice", () => {
	expect(phoneSourceTasks(waiting, ["task:1", "jira:ACME-7"])).toEqual([
		{
			id: "slack:C0123-1700000000.000100",
			title: "Title of slack:C0123-1700000000.000100",
			notes: "Can you look at the build?",
			source: "Slack",
			upNext: undefined,
			started: false,
			ran: false,
		},
		{
			id: "jira:ACME-7",
			title: "Title of jira:ACME-7",
			notes: undefined,
			source: "Jira",
			upNext: 1,
			started: false,
			ran: false,
		},
	]);
});

test("Start and Done on the phone find the row by its key, and leave my own tasks to their ids", () => {
	expect(phoneSourceRow(waiting, "jira:ACME-7")?.title).toBe(
		"Title of jira:ACME-7",
	);
	expect(phoneSourceRow(waiting, "task:1")).toBeUndefined();
	expect(phoneSourceRow(waiting, "1")).toBeUndefined();
});

test("the phone's look fetches once per two minutes, its refresh button always", () => {
	const last = 1_000_000;
	// The phone asks every few seconds: nothing until the poll interval passed.
	expect(lookFetches(last, last + 3_000, 120_000)).toBe(false);
	expect(lookFetches(last, last + 120_000, 120_000)).toBe(true);
	// The first look since Odin started.
	expect(lookFetches(0, last, 120_000)).toBe(true);
	// The refresh button.
	expect(lookFetches(last, last + 3_000, 0)).toBe(true);
});
