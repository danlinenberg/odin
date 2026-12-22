import { expect, test } from "bun:test";
import { fileHref, fileTarget, isPathCode, pathsInText } from "./file-paths";

const found = (text: string) =>
	pathsInText(text).map(({ start, end }) => text.slice(start, end));

test("pathsInText: files in a sentence, without its punctuation", () => {
	expect(
		found("Saved to /Users/me/out/report.csv. Notes: ~/notes/a.md, done"),
	).toEqual(["/Users/me/out/report.csv", "~/notes/a.md"]);
	expect(found("See (/tmp/shot.png) and C:\\Users\\me\\a.txt")).toEqual([
		"/tmp/shot.png",
		"C:\\Users\\me\\a.txt",
	]);
});

test("pathsInText: routes, URLs, globs and relative paths are not files", () => {
	expect(
		found(
			"GET /api/users, https://example.com/home/me, src/home/a.ts, ./tmp/x, and/or",
		),
	).toEqual([]);
});

test("isPathCode: one path, spaces and all, but not a command", () => {
	expect(isPathCode("/Users/me/My Files/plan 2.pdf")).toBe(true);
	expect(isPathCode("~/dev/app")).toBe(true);
	expect(isPathCode("~/bin/tool --flag")).toBe(false);
	expect(isPathCode("/tmp/run.sh /tmp/out")).toBe(false);
	expect(isPathCode("cat ~/a.md")).toBe(false);
	expect(isPathCode("~/dev/*/a.md")).toBe(false);
});

test("a file link keeps odd characters and drops the line number", () => {
	expect(fileTarget(fileHref("/tmp/a b#1%.ts:12:3"))).toBe("/tmp/a b#1%.ts");
	expect(fileTarget("#reply=a/b")).toBeNull();
	expect(fileTarget("#file=%E0%A4%A")).toBeNull();
});
