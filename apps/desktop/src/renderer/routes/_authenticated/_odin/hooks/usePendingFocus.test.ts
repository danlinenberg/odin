import { afterEach, describe, expect, it } from "bun:test";
import {
	blockedMove,
	focusSessionInItsProfile,
	focusStarted,
	usePendingFocus,
} from "./usePendingFocus";

describe("blockedMove", () => {
	afterEach(() => usePendingFocus.getState().setShown(null));

	it("lets a move through when no session is open", () => {
		expect(blockedMove(undefined)).toBeNull();
	});

	it("refuses another session's move while one is open", () => {
		usePendingFocus.getState().setShown("pane-a");
		expect(blockedMove(undefined)).toContain("Not done");
		expect(blockedMove("pane-b")).toContain("Not done");
	});

	it("lets the open session itself move the window", () => {
		usePendingFocus.getState().setShown("pane-a");
		expect(blockedMove("pane-a")).toBeNull();
	});
});

describe("focusStarted", () => {
	afterEach(() => {
		usePendingFocus.getState().clear();
		usePendingFocus.getState().setPilot(false);
	});

	it("opens the session a new task started", () => {
		expect(focusStarted("pane-a")).toBe(true);
		expect(usePendingFocus.getState().paneId).toBe("pane-a");
	});

	it("leaves it in the background while Auto pilot is on screen", () => {
		usePendingFocus.getState().setPilot(true);
		expect(focusStarted("pane-a")).toBe(false);
		expect(usePendingFocus.getState().paneId).toBeNull();
	});
});

describe("focusSessionInItsProfile", () => {
	afterEach(() => usePendingFocus.getState().clear());

	it("switches to the session's profile before opening it", () => {
		const switched: string[] = [];
		focusSessionInItsProfile("pane-b", "work", "default", (id) =>
			switched.push(id),
		);
		expect(switched).toEqual(["work"]);
		expect(usePendingFocus.getState().paneId).toBe("pane-b");
	});

	it("stays put when the session is in the profile on screen", () => {
		const switched: string[] = [];
		focusSessionInItsProfile("pane-a", "work", "work", (id) =>
			switched.push(id),
		);
		expect(switched).toEqual([]);
		expect(usePendingFocus.getState().paneId).toBe("pane-a");
	});

	it("reads an unstamped session as the default profile", () => {
		const switched: string[] = [];
		focusSessionInItsProfile("pane-old", undefined, "work", (id) =>
			switched.push(id),
		);
		expect(switched).toEqual(["default"]);
	});
});
