import { expect, test } from "bun:test";
import { hoursLeft } from "./hours-left";

const at = (hour: number, minute: number) =>
	hoursLeft(new Date(2026, 9, 20, hour, minute).getTime());

test("only full hours after now, up to 23:00", () => {
	expect(at(20, 26)).toEqual(["21:00", "22:00", "23:00"]);
	expect(at(20, 0)[0]).toBe("21:00");
	expect(at(7, 59)[0]).toBe("08:00");
});

test("nothing is left in the day's last hour", () => {
	expect(at(23, 5)).toEqual([]);
});
