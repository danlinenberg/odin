import { describe, expect, test } from "bun:test";
import {
	fileToken,
	insertFile,
	insertMention,
	matchFiles,
	matchLibrary,
} from "./file-picker";

const FILES = [
	"README.md",
	"apps/desktop/src/renderer/routes/_authenticated/_odin/board/ChatView.tsx",
	"apps/desktop/src/renderer/routes/_authenticated/_odin/components/skill-picker.ts",
	"apps/desktop/src/lib/trpc/routers/skills.ts",
	"apps/desktop/package.json",
	"package.json",
	"docs/chat.md",
];

describe("fileToken", () => {
	test("opens on an @ token at the end", () => {
		expect(fileToken("@")).toBe("");
		expect(fileToken("look at @chat")).toBe("chat");
		expect(fileToken("look at @apps/desktop/")).toBe("apps/desktop/");
	});

	test("stays closed otherwise", () => {
		expect(fileToken("")).toBeUndefined();
		expect(fileToken("look at @chat and fix it")).toBeUndefined();
		// An email address, not a mention
		expect(fileToken("mail dan@acme")).toBeUndefined();
		// Already picked: the space after it closes the picker
		expect(fileToken("@README.md ")).toBeUndefined();
	});
});

describe("matchFiles", () => {
	test("a name that starts with the text comes first", () => {
		expect(matchFiles(FILES, "skill")).toEqual([
			"apps/desktop/src/lib/trpc/routers/skills.ts",
			"apps/desktop/src/renderer/routes/_authenticated/_odin/components/skill-picker.ts",
		]);
	});

	test("a name match beats a folder match, then letters along the name", () => {
		expect(matchFiles(FILES, "chat")).toEqual([
			"docs/chat.md",
			"apps/desktop/src/renderer/routes/_authenticated/_odin/board/ChatView.tsx",
		]);
		expect(matchFiles(FILES, "docs")).toEqual(["docs/chat.md"]);
		expect(matchFiles(FILES, "chtvw")).toEqual([
			"apps/desktop/src/renderer/routes/_authenticated/_odin/board/ChatView.tsx",
		]);
	});

	test("ignores case", () => {
		expect(matchFiles(FILES, "READ")).toEqual(["README.md"]);
		expect(matchFiles(FILES, "chatview")).toHaveLength(1);
	});

	test("nearer the root first, on equal fit", () => {
		expect(matchFiles(FILES, "package")).toEqual([
			"package.json",
			"apps/desktop/package.json",
		]);
	});

	test("an empty token lists the shallow files first, capped", () => {
		expect(matchFiles(FILES, "", 3)).toEqual([
			"README.md",
			"package.json",
			"docs/chat.md",
		]);
	});

	test("no match, no list", () => {
		expect(matchFiles(FILES, "zzz")).toEqual([]);
	});
});

describe("insertFile", () => {
	test("replaces the token with the path and a space", () => {
		expect(insertFile("look at @chat", "docs/chat.md")).toBe(
			"look at @docs/chat.md ",
		);
		expect(insertFile("@", "README.md")).toBe("@README.md ");
	});

	test("quotes a path with a space in it", () => {
		expect(insertFile("@my", "docs/my notes.md")).toBe('@"docs/my notes.md" ');
	});

	test("keeps what was typed before", () => {
		expect(insertFile("compare @a with @pack", "package.json")).toBe(
			"compare @a with @package.json ",
		);
	});
});

describe("matchLibrary", () => {
	const ITEMS = [
		{
			key: "a",
			source: "artifact",
			title: "Q3 roadmap",
			url: "https://claude.ai/a",
		},
		{ key: "s", source: "session", title: "Roadmap session" },
		{
			key: "/Users/me/.odin/docs/road map.md",
			source: "doc",
			title: "Road map notes",
		},
		{
			key: "n",
			source: "notion",
			title: "Hiring plan",
			url: "https://notion.so/n",
		},
	];

	test("matches titles, skips rows with nothing to link", () => {
		expect(matchLibrary(ITEMS, "road", true).map((m) => m.mention)).toEqual([
			"https://claude.ai/a",
			'@"/Users/me/.odin/docs/road map.md"',
		]);
	});

	test("a session that can't read local files gets no docs", () => {
		expect(matchLibrary(ITEMS, "", false).map((m) => m.item.key)).toEqual([
			"a",
			"n",
		]);
	});

	test("inserts the mention in place of the token", () => {
		expect(insertMention("see @road", "https://claude.ai/a")).toBe(
			"see https://claude.ai/a ",
		);
	});
});
