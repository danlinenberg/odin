import { expect, test } from "bun:test";
import { startedPane, waitingTasks } from "./started-pane";

test("a launch that failed is an error the phone shows, not an empty answer", () => {
	expect(startedPane('{"paneId":"p1"}')).toEqual({ paneId: "p1" });
	expect(startedPane("No backlog task has those ids.")).toEqual({});
	expect(() =>
		startedPane('{"error":"No room on the host."}', "Saved, not started: "),
	).toThrow("Saved, not started: No room on the host.");
});

test("the phone's Tasks lists every task with no session open, as All does", () => {
	const fresh = { id: "a", started: false, ran: false };
	const ended = { id: "b", started: false, ran: true };
	const open = { id: "c", started: true, ran: true };
	expect(waitingTasks([fresh, ended, open])).toEqual([fresh, ended]);
});
