import { expect, test } from "bun:test";
import { type CloudOnly, cloudOnlyBlocker } from "./cloud-only";

const here = { remote: false, isResume: false, isPastConnect: true };
test.each<[CloudOnly, Partial<typeof here>, string | null]>([
	["yes", {}, "Connect it in Settings > Remote"],
	["yes", { remote: true }, null],
	["yes", { isResume: true }, "Start it as a new task"],
	["no", {}, null],
	["unknown", { remote: true }, "could not read your GitHub teams"],
	["no-github", {}, "Connect GitHub first"],
	["no-github", { isPastConnect: false }, null],
])("%s, %o", (rule, given, said) => {
	const blocker = cloudOnlyBlocker(rule, { ...here, ...given });
	if (said) expect(blocker).toContain(said);
	else expect(blocker).toBeNull();
});
