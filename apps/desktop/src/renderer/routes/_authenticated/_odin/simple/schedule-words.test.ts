import { describe, expect, it } from "bun:test";
import { scheduleFromWords } from "./schedule-words";

const read = (text: string) => {
	const said = scheduleFromWords(text);
	return said && [said.cron, said.job];
};

describe("scheduleFromWords", () => {
	it.each([
		["Every weekday at 9, sum up my messages", "0 9 * * 1,2,3,4,5"],
		["every day at 5:30pm sum up my messages", "30 17 * * *"],
		["Sum up my messages every morning", "0 9 * * *"],
		["Sum up my messages every Monday and Thursday at 10:15", "15 10 * * 1,4"],
		["Sum up my messages on Tuesdays", "0 9 * * 2"],
		["Every Friday afternoon, sum up my messages", "0 14 * * 5"],
		["every hour sum up my messages", "0 * * * *"],
		["Every 15 minutes, sum up my messages", "*/15 * * * *"],
		["On the 1st of every month at noon, sum up my messages", "0 12 1 * *"],
		["Every weekend at 12am sum up my messages", "0 0 * * 0,6"],
	])("%s", (text, cron) => {
		expect(read(text)).toEqual([cron, "Sum up my messages"]);
	});

	it("keeps a number that isn't a time in the job", () => {
		expect(read("Every day at 8 list 10 new recipes")).toEqual([
			"0 8 * * *",
			"List 10 new recipes",
		]);
	});

	it.each([
		"Sum up my messages",
		"Every day at 9",
		"Every day at 25, sum up my messages",
		"On the 31st of every month, sum up my messages",
		"",
	])("asks again for: %s", (text) => {
		expect(scheduleFromWords(text)).toBeNull();
	});
});
