import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newestProject, withinLimit } from "./first-run";

test("a check that fails or hangs has no answer", async () => {
	expect(await withinLimit(Promise.resolve(1))).toBe(1);
	expect(await withinLimit(Promise.reject(new Error("no")))).toBeNull();
	expect(await withinLimit(new Promise(() => {}), 10)).toBeNull();
});

test("the newest project is the one Git wrote to last", async () => {
	const root = mkdtempSync(join(tmpdir(), "first-run-"));
	const repo = (name: string, at?: number) => {
		const logs = join(root, name, ".git", "logs");
		mkdirSync(logs, { recursive: true });
		if (at) {
			writeFileSync(join(logs, "HEAD"), "");
			utimesSync(join(logs, "HEAD"), at, at);
		}
		return join(root, name);
	};
	const [old, recent, bare] = [
		repo("old", 1000),
		repo("recent", 2000),
		repo("bare"),
	];
	writeFileSync(
		join(recent, ".git", "config"),
		'[remote "origin"]\n\turl = git@github.com:acme/recent.git\n',
	);
	expect(await newestProject([old, recent, bare])).toEqual({
		path: recent,
		name: "recent",
		at: 2_000_000,
		onGithub: true,
	});
	expect(await newestProject([bare])).toBeNull();
	expect(await newestProject([])).toBeNull();
});
