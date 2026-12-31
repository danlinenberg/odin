import { beforeEach, describe, expect, it } from "bun:test";
import type { AllItem } from "../all/all-items";
import type { StartResult } from "../all/use-start-item";
import { launchTask, useStartingTasks } from "./start-task";

const item = { key: "task:1" } as AllItem;
const context = { guidelines: "", images: [] };
const isStarting = () => useStartingTasks.getState().keys.includes(item.key);

/** A launch that takes as long as the test says, and what was starting when the session list was read. */
function slowLaunch() {
	let answer = (_result: StartResult) => {};
	let fail = (_error: Error) => {};
	const seen: boolean[] = [];
	const tasks = {
		start: () =>
			new Promise<StartResult>((resolve, reject) => {
				answer = resolve;
				fail = reject;
			}),
		refreshSessions: async () => void seen.push(isStarting()),
	} as unknown as Parameters<typeof launchTask>[1];
	return {
		tasks,
		seen,
		answer: (result: StartResult) => answer(result),
		fail: (error: Error) => fail(error),
	};
}

describe("launchTask", () => {
	beforeEach(() => useStartingTasks.setState({ keys: [] }));

	it("counts the task as started from the click until its session is listed", async () => {
		const launch = slowLaunch();
		const started = launchTask(item, launch.tasks, context);
		expect(isStarting()).toBe(true);
		launch.answer({ ok: true, paneId: "pane-1", sessionId: "s1" });
		expect((await started).ok).toBe(true);
		expect(launch.seen).toEqual([true]);
		expect(isStarting()).toBe(false);
	});

	it("puts the task back when it did not start", async () => {
		const launch = slowLaunch();
		const refused = launchTask(item, launch.tasks, context);
		launch.answer({ ok: false, error: "No folder" });
		expect((await refused).ok).toBe(false);
		expect(isStarting()).toBe(false);

		const broken = launchTask(item, launch.tasks, context);
		launch.fail(new Error("offline"));
		expect(await broken).toEqual({ ok: false, error: "offline" });
		expect(isStarting()).toBe(false);
	});

	it("keeps a start under way when a second one on the task is refused", async () => {
		const first = slowLaunch();
		const second = slowLaunch();
		const started = launchTask(item, first.tasks, context);
		const refused = launchTask(item, second.tasks, context);
		second.answer({ ok: false, error: "already starting" });
		await refused;
		expect(isStarting()).toBe(true);
		first.answer({ ok: false, error: "x" });
		await started;
		expect(isStarting()).toBe(false);
	});
});
