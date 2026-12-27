import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPhoneUse, endedForPhone, PHONE_USE_MS } from "./phone-use";

test("a turn notifies when it ended after the phone drove the session, within 12 hours", () => {
	expect(endedForPhone(20, 10)).toBe(true);
	expect(endedForPhone(10, 20)).toBe(false);
	expect(endedForPhone(10 + PHONE_USE_MS, 10)).toBe(false);
	expect(endedForPhone(20, undefined)).toBe(false);
});

test("keeps each session's last use, and drops the old ones", () => {
	const file = join(mkdtempSync(join(tmpdir(), "odin-use-")), "a", "used.json");
	const use = createPhoneUse(() => file);
	expect(use.all()).toEqual({});
	use.mark("one", 1);
	use.mark("two", 2);
	use.mark("two", 3);
	expect(use.all()).toEqual({ one: 1, two: 3 });
	use.mark("three", PHONE_USE_MS + 2);
	expect(use.all()).toEqual({ two: 3, three: PHONE_USE_MS + 2 });
});
