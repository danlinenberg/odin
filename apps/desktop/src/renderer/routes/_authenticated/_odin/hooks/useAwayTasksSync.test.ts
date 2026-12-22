import { describe, expect, it } from "bun:test";
import { doneChecker } from "renderer/stores/done-check";
import {
	hostDone,
	newMarks,
	openTodos,
	panesOnSession,
	wokeUp,
} from "./useAwayTasksSync";

describe("hostDone", () => {
	it("hides rows a session took here, even after a newer mention", () => {
		const sent = hostDone({ "jira:A-1": { at: 5, url: null } }, ["pr:7"]);
		const isDone = doneChecker(
			Object.fromEntries(
				Object.entries(sent).map(([k, r]) => [
					k,
					{ ...r, title: "", source: "" },
				]),
			),
		);
		expect(
			isDone({ key: "pr:7", mention: { at: new Date().toISOString() } }),
		).toBe(true);
		expect(isDone({ key: "jira:A-1" })).toBe(true);
		expect(isDone({ key: "task:open" })).toBe(false);
	});

	it("keeps a Done row's own time, so a newer mention still brings it back", () => {
		expect(
			hostDone({ "slack:1": { at: 5, url: "u" } }, ["slack:1"])["slack:1"],
		).toEqual({
			at: 5,
			url: "u",
		});
	});
});

describe("openTodos", () => {
	it("leaves out tasks done or taken here", () => {
		const done = hostDone({ "task:done": { at: 5, url: null } }, [
			"task:taken",
		]);
		expect(
			openTodos([{ id: "done" }, { id: "taken" }, { id: "open" }], done),
		).toEqual([{ id: "open" }]);
	});
});

describe("wokeUp", () => {
	it("reads a long gap between ticks as the Mac back from sleep, not a late tick", () => {
		expect(wokeUp(0, 65_000)).toBe(false);
		expect(wokeUp(0, 10 * 60_000)).toBe(true);
	});
});

describe("panesOnSession", () => {
	it("finds the board's sessions on a conversation ended from the phone", () => {
		const panes = {
			a: { claudeSessionId: "s1" },
			b: {},
			c: { claudeSessionId: "s2" },
		};
		expect(panesOnSession("s1", panes, { b: "s1" })).toEqual(["a", "b"]);
		// A task's Done carries no session: no pane ends.
		expect(panesOnSession("", { d: {} }, {})).toEqual([]);
	});
});

describe("newMarks", () => {
	it("takes a Done mark the host still keeps in once", () => {
		const seen = new Set<string>();
		const mark = { key: "task:1", sessionId: "", at: 10 };
		expect(newMarks([mark], seen)).toEqual([mark]);
		const later = { key: "task:1", sessionId: "", at: 20 };
		expect(newMarks([mark, later], seen)).toEqual([later]);
	});
});
