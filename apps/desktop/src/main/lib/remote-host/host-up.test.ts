import { afterAll, expect, test } from "bun:test";
import { rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { ODIN_HOME_DIR } from "../app-environment";
import { hostUpSince, markHostUp } from "./host-up";

const id = `i-test-${process.pid}-${Date.now()}`;
afterAll(() =>
	rmSync(join(ODIN_HOME_DIR, "remote-hosts", `${id}.up`), { force: true }),
);

test("a pane waits its own delay after another pane gets in", async () => {
	const before = Date.now() - 1_000;
	await markHostUp(id);
	const up = statSync(join(ODIN_HOME_DIR, "remote-hosts", `${id}.up`)).mtimeMs;
	expect(hostUpSince(id, before, 0, up)).toBe(true);
	expect(hostUpSince(id, before, 20_000, up + 19_999)).toBe(false);
	expect(hostUpSince(id, before, 20_000, up + 20_000)).toBe(true);
	// A mark from before this wait started never wakes it.
	expect(hostUpSince(id, up + 1, 0, up + 60_000)).toBe(false);
});
