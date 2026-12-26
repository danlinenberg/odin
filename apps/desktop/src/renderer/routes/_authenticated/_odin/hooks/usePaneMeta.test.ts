import { describe, expect, it } from "bun:test";
import { replyTodoText, usePaneMeta } from "./usePaneMeta";

describe("forgetPane", () => {
	it("drops every entry for the removed pane and keeps the others", () => {
		const s = usePaneMeta.getState();
		s.setTitle("p1", "gone");
		s.setBrief("p1", "gone");
		s.setContact("p1", "dan");
		s.setNotes("p1", "gone");
		s.setSessionId("p1", "sess-1");
		s.setPaneForPage("page-1", "p1");
		s.setTitle("p2", "stays");
		s.setPaneForPage("page-2", "p2");

		s.forgetPane("p1");

		const after = usePaneMeta.getState();
		expect(after.titleByPane).toEqual({ p2: "stays" });
		expect(after.briefByPane.p1).toBeUndefined();
		expect(after.contactByPane.p1).toBeUndefined();
		expect(after.notesByPane.p1).toBeUndefined();
		expect(after.sessionIdByPane.p1).toBeUndefined();
		// reverse map: the page must look session-less again, p2's link intact
		expect(after.paneByPage).toEqual({ "page-2": "p2" });
	});
});

describe("setNotes", () => {
	it("keeps a note and removes the key when it's cleared", () => {
		const s = usePaneMeta.getState();
		s.setNotes("p3", "check the migration");
		expect(usePaneMeta.getState().notesByPane.p3).toBe("check the migration");

		s.setNotes("p3", "   ");
		expect("p3" in usePaneMeta.getState().notesByPane).toBe(false);
	});
});

describe("todos", () => {
	it("adds a submitted note, ticks it, and removes it", () => {
		const s = usePaneMeta.getState();
		s.addTodo("p4", "  ask about the contract endpoint ");
		s.addTodo("p4", "   ");
		s.addTodo("p4", "check the migration");
		s.updateTodo("p4", 0, true);
		expect(usePaneMeta.getState().todosByPane.p4).toEqual([
			{ text: "ask about the contract endpoint", done: true },
			{ text: "check the migration" },
		]);

		s.editTodo("p4", 1, " check the down migration ");
		s.editTodo("p4", 1, "  ");
		expect(usePaneMeta.getState().todosByPane.p4?.[1]).toEqual({
			text: "check the down migration",
		});

		s.updateTodo("p4", 0);
		s.updateTodo("p4", 0);
		expect("p4" in usePaneMeta.getState().todosByPane).toBe(false);
	});
});

describe("moveTodo", () => {
	it("moves a to-do up or down and keeps the rest in order", () => {
		const s = usePaneMeta.getState();
		for (const text of ["a", "b", "c", "d"]) s.addTodo("p7", text);
		s.updateTodo("p7", 0, true);
		const order = () =>
			usePaneMeta.getState().todosByPane.p7?.map((t) => t.text);

		s.moveTodo("p7", 0, 2);
		expect(order()).toEqual(["b", "c", "a", "d"]);
		expect(usePaneMeta.getState().todosByPane.p7?.[2]).toEqual({
			text: "a",
			done: true,
		});

		s.moveTodo("p7", 3, 0);
		expect(order()).toEqual(["d", "b", "c", "a"]);

		// Out of range or in place: nothing changes.
		const before = usePaneMeta.getState().todosByPane.p7;
		s.moveTodo("p7", 1, 9);
		s.moveTodo("p7", -1, 0);
		s.moveTodo("p7", 2, 2);
		s.moveTodo("missing", 0, 1);
		expect(usePaneMeta.getState().todosByPane.p7).toBe(before);
		expect("missing" in usePaneMeta.getState().todosByPane).toBe(false);
	});
});

describe("addTodos", () => {
	it("appends the agent's items once, after yours", () => {
		const s = usePaneMeta.getState();
		s.addTodo("p5", "mine");
		s.addTodos("p5", ["Merge #12", " ", "Merge #12", "mine"]);
		s.addTodos("p5", ["Merge #12", "Reply on the thread"]);
		expect(usePaneMeta.getState().todosByPane.p5).toEqual([
			{ text: "mine" },
			{ text: "Merge #12", from: "Merge #12" },
			{ text: "Reply on the thread", from: "Reply on the thread" },
		]);
	});
	it("copies plain text, and an edited copy still counts as added", () => {
		const s = usePaneMeta.getState();
		s.addTodos("p6", ["Merge **PR #12** in [repo](https://x/12) with `bun`"]);
		const [todo] = usePaneMeta.getState().todosByPane.p6;
		expect(todo.text).toBe("Merge PR #12 in repo with bun");
		usePaneMeta.setState((st) => ({
			todosByPane: { ...st.todosByPane, p6: [{ ...todo, text: "edited" }] },
		}));
		s.addTodos("p6", ["Merge **PR #12** in [repo](https://x/12) with `bun`"]);
		expect(usePaneMeta.getState().todosByPane.p6).toHaveLength(1);
	});
});

describe("Done then resume", () => {
	it("hands your notes and links to the resumed conversation's new pane", () => {
		const s = usePaneMeta.getState();
		s.setNotes("old", "ping QA after deploy");
		s.addTodo("old", "ask about retries");
		s.addLink("old", "https://x.test/doc", "doc");
		s.setHidden("old", "https://x.test/noise", true);
		s.setName("old", "https://x.test/art", "proposal");

		s.forgetPane("old", "sess-9");
		expect(usePaneMeta.getState().notesByPane.old).toBeUndefined();

		s.adoptSession("new", "sess-9");
		const after = usePaneMeta.getState();
		expect(after.notesByPane.new).toBe("ping QA after deploy");
		expect(after.todosByPane.new).toEqual([{ text: "ask about retries" }]);
		expect(after.linksByPane.new).toEqual([
			{ url: "https://x.test/doc", name: "doc" },
		]);
		expect(after.hiddenByPane.new).toEqual(["https://x.test/noise"]);
		expect(after.namesByPane.new).toEqual({ "https://x.test/art": "proposal" });
		expect(after.keptBySession["sess-9"]).toBeUndefined();
	});
});

describe("Done keeps the star and priority for a resume", () => {
	it("under the conversation id, until the resumed card takes them", () => {
		const s = usePaneMeta.getState();
		const card = { odinStarred: true, odinPriority: "high" as const };
		s.forgetPane("starred", "sess-10", card);
		expect(usePaneMeta.getState().keptBySession["sess-10"].card).toEqual(card);
		s.adoptSession("new", "sess-10");
		expect(usePaneMeta.getState().keptBySession["sess-10"]).toBeUndefined();
	});

	it("keeps its Ping me watches too", () => {
		const watches = { "jira:A-1": { title: "t", paneId: "old" } };
		usePaneMeta.getState().forgetPane("old", "sess-12", {}, watches);
		expect(usePaneMeta.getState().keptBySession["sess-12"].watches).toEqual(
			watches,
		);
	});

	it("keeps nothing for a card with neither", () => {
		usePaneMeta.getState().forgetPane("plain", "sess-11", {});
		expect(usePaneMeta.getState().keptBySession["sess-11"]).toBeUndefined();
	});
});

describe("reply to-dos", () => {
	it("saves a reply once, named after its first line", () => {
		const s = usePaneMeta.getState();
		const text = replyTodoText("## Test flow\n\n1. open the board");
		s.addTodo("p9", text, "uuid-1");
		s.addTodo("p9", "again", "uuid-1");
		expect(usePaneMeta.getState().todosByPane.p9).toEqual([
			{ text: "Test flow", reply: "uuid-1" },
		]);
	});

	it("cuts a long first line and drops markdown", () => {
		expect(replyTodoText("\n- run **bun test** in `apps`")).toBe(
			"run bun test in apps",
		);
		expect(replyTodoText("x".repeat(200))).toHaveLength(80);
	});
});

describe("setName", () => {
	it("renames a link and an empty name clears it", () => {
		const s = usePaneMeta.getState();
		s.setName("pn", "https://x.test/a", "  my deck ");
		expect(usePaneMeta.getState().namesByPane.pn).toEqual({
			"https://x.test/a": "my deck",
		});
		s.setName("pn", "https://x.test/a", " ");
		expect(usePaneMeta.getState().namesByPane.pn).toBeUndefined();
	});
});
