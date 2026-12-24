import { expect, test } from "bun:test";
import {
	boardSections,
	launchNotes,
	remoteCloud,
	sectionItems,
	statusLine,
} from "./cards";

test("a column lists starred first, then by last activity", () => {
	const row = (paneId: string, statusAt: number | null, starred = false) =>
		({ paneId, title: paneId, column: "idle", statusAt, starred }) as never;
	const idle = boardSections([
		row("old", 1),
		row("new", 3),
		row("never", null),
		row("star", 0, true),
	]).find((s) => s.key === "idle");
	expect(idle?.rows.map((r) => r.paneId)).toEqual([
		"star",
		"new",
		"old",
		"never",
	]);
});

test("Ping me sessions waiting on someone else get their own section above Idle", () => {
	const row = (paneId: string, column: string, waiting?: true) =>
		({ paneId, title: paneId, column, statusAt: 0, waiting }) as never;
	const sections = boardSections([
		row("ping", "idle", true),
		row("idle", "idle"),
		row("needs", "permission"),
	]);
	expect(sections.map((s) => s.key)).toEqual([
		"permission",
		"working",
		"review",
		"waiting",
		"idle",
	]);
	const rows = (key: string) =>
		sections.find((s) => s.key === key)?.rows.map((r) => r.paneId);
	expect(rows("waiting")).toEqual(["ping"]);
	expect(rows("idle")).toEqual(["idle"]);
	// No Ping me session waiting: no empty section for it.
	expect(
		boardSections([row("idle", "idle")]).some((s) => s.key === "waiting"),
	).toBe(false);
});

test("a remote card's cloud wears the colour of its link to the host", () => {
	expect(remoteCloud(true).className).toBe("text-success");
	expect(remoteCloud(false).className).toBe("text-danger");
	expect(remoteCloud(false).label).toBe("Remote, offline");
	// An older Odin sends no state: a plain cloud, no claim either way.
	expect(remoteCloud(undefined).className).toBe("text-foreground");
});

test("a session blocked on an expired AWS sign-in says so first", () => {
	expect(launchNotes({ remote: "i-0abc" })).toEqual([]);
	const notes = launchNotes({ remote: "i-0abc", awsSignIn: true, queued: "x" });
	expect(notes[0]).toContain("your AWS sign-in expired");
	expect(notes[1]).toBe("Waiting to start: x");
});

test("a section's group of two or more members gets a heading that folds them away", () => {
	const row = (paneId: string, group?: string, leader?: true) =>
		({
			paneId,
			title: paneId,
			column: "working",
			statusAt: 0,
			...(group && {
				group: { name: group, color: "blue", ...(leader && { leader: true }) },
			}),
		}) as never;
	const rows = [
		row("lone", "x"),
		row("solo"),
		row("a", "team"),
		row("b", "team", true),
	];
	const open = sectionItems(rows, []);
	expect(
		open.map((item) =>
			item.kind === "card" ? item.session.paneId : `H:${item.group.name}`,
		),
	).toEqual(["lone", "solo", "H:team", "a", "b"]);
	// The heading borrows the leader's chip, so it says "Parent · team".
	const heading = open.find((item) => item.kind === "heading");
	expect(heading?.kind === "heading" && heading.group.leader).toBe(true);
	expect(heading?.kind === "heading" && heading.count).toBe(2);
	// Fold hides the group's cards but keeps the heading as the handle.
	const folded = sectionItems(rows, ["team"]);
	expect(
		folded.map((item) =>
			item.kind === "card" ? item.session.paneId : `H:${item.group.name}`,
		),
	).toEqual(["lone", "solo", "H:team"]);
	const folHeading = folded.find((item) => item.kind === "heading");
	expect(folHeading?.kind === "heading" && folHeading.folded).toBe(true);
});

test("a session screen the Mac stopped answering doesn't read as live", () => {
	expect(statusLine("working", false).label).toBe("Working");
	const stale = statusLine("working", true);
	expect(stale.label).toBe("Not connected - last seen Working");
	expect(stale.color).toBe(statusLine("idle", false).color);
});
