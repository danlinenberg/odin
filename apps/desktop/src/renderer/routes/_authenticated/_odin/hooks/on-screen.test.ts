import { beforeEach, expect, test } from "bun:test";
import { useTabsStore } from "renderer/stores/tabs/store";
import type { Pane } from "renderer/stores/tabs/types";
import { CROW_TAG } from "shared/odin-tags";
import { onScreen, onScreenNote, sessionLink } from "./on-screen";
import { usePendingFocus } from "./usePendingFocus";

const pane = (id: string, more: Partial<Pane> = {}) =>
	({ id, tabId: "t", type: "terminal", name: id, ...more }) as Pane;

beforeEach(() => {
	useTabsStore.setState({
		panes: {
			open: pane("open", {
				odinTaskTitle: "Fix the export",
				claudeSessionId: "s-open",
			}),
			raven: pane("raven", { odinTags: [CROW_TAG] }),
		},
	});
	usePendingFocus.getState().setShown(null);
});

test("the session in the drawer is what the question is about", () => {
	expect(onScreen()).toBeNull();
	expect(onScreenNote(onScreen())).toBe("");
	usePendingFocus.getState().setShown("open");
	const note = onScreenNote(onScreen());
	expect(note).toContain('the session "Fix the export"');
	expect(note).toContain("action=history session=s-open");
	expect(note).toContain("#session=open");
});

test("the raven's own chat in the drawer is not", () => {
	usePendingFocus.getState().setShown("raven");
	expect(onScreen()).toBeNull();
});

test("a session on the board links to its card, a finished one to itself", () => {
	expect(sessionLink("s-open")).toBe("#session=open");
	expect(sessionLink("s-gone")).toBe("#session=s-gone");
});

test("a task's note names its row, its text as content, and its sessions", () => {
	const note = onScreenNote({
		kind: "task",
		title: "Export is broken",
		item: {
			key: "jira:ACME-12",
			source: "Jira",
			url: "https://example.com/ACME-12",
			body: "x".repeat(20_000),
		},
		sessionIds: ["s-open"],
	});
	expect(note).toContain("jira:ACME-12 (Jira), https://example.com/ACME-12");
	expect(note).toContain("action=history session=s-open");
	expect(note.length).toBeLessThan(4_000);
});
