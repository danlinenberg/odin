import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { needsRestart, pullMainIfClean } from "./dev-pull-main";

const git = (cwd: string, ...args: string[]) =>
	execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();

function setup() {
	const root = mkdtempSync(join(tmpdir(), "pull-main-"));
	const origin = join(root, "origin.git");
	const clone = join(root, "clone");
	const commit = (message: string) =>
		git(
			clone,
			"-c",
			"user.email=a@example.com",
			"-c",
			"user.name=A",
			"commit",
			"-q",
			"--allow-empty",
			"-m",
			message,
		);
	execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
	execFileSync("git", ["clone", "-q", origin, clone]);
	git(clone, "checkout", "-q", "-b", "main");
	commit("one");
	commit("two");
	git(clone, "push", "-q", "origin", "main");
	git(clone, "reset", "-q", "--hard", "HEAD~1");
	return { origin, clone };
}

describe("pullMainIfClean", () => {
	test("leaves a pull that needs a restart for later, unless told to restart", async () => {
		const { clone } = setup();
		git(clone, "reset", "-q", "--hard", "origin/main");
		mkdirSync(join(clone, "packages"));
		writeFileSync(join(clone, "packages/a.ts"), "export {};");
		git(clone, "add", "packages/a.ts");
		git(
			clone,
			"-c",
			"user.email=a@example.com",
			"-c",
			"user.name=A",
			"commit",
			"-q",
			"-m",
			"main-process code",
		);
		git(clone, "push", "-q", "origin", "main");
		git(clone, "reset", "-q", "--hard", "HEAD~1");
		const before = git(clone, "rev-parse", "HEAD");
		expect(await pullMainIfClean(clone, false)).toBe("skipped");
		expect(git(clone, "rev-parse", "HEAD")).toBe(before);
		expect(await pullMainIfClean(clone, true)).toBe("restart");
	});

	test("fast-forwards a clean main, leaves a dirty one alone", async () => {
		const { origin, clone } = setup();
		writeFileSync(join(clone, "dirty.txt"), "x");
		git(clone, "add", "dirty.txt");
		expect(await pullMainIfClean(clone, true)).toBe("skipped");
		git(clone, "reset", "-q");
		expect(await pullMainIfClean(clone, true)).toBe("pulled");
		expect(git(clone, "rev-parse", "HEAD")).toBe(
			git(origin, "rev-parse", "main"),
		);
		expect(await pullMainIfClean(clone, true)).toBe("current");
		git(clone, "checkout", "-q", "-b", "other");
		expect(await pullMainIfClean(clone, true)).toBe("skipped");
	});
});

test("needsRestart: code outside the renderer, not tests or docs", () => {
	expect(needsRestart("apps/desktop/src/lib/trpc/routers/index.ts")).toBe(true);
	expect(needsRestart("apps/desktop/src/shared/oss-tools.ts")).toBe(true);
	expect(needsRestart("packages/ui/src/button.tsx")).toBe(true);
	expect(needsRestart("apps/desktop/src/renderer/index.tsx")).toBe(false);
	expect(needsRestart("apps/desktop/src/main/lib/x.test.ts")).toBe(false);
	expect(needsRestart("README.md")).toBe(false);
});
