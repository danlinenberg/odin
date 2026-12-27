import { describe, expect, it } from "bun:test";
import { artifactId, findLibraryItems, isJunk } from "./library-search";

const pool = [
	"Notion at Imagen dashboard",
	"AFFiNE pricing",
	"Notion export guide",
];
const find = (query: string, limit?: number) =>
	findLibraryItems(pool, query, (item) => item, limit);

describe("findLibraryItems", () => {
	it("needs every word, in any case and order", () => {
		expect(find("notion")).toEqual([pool[0], pool[2]]);
		expect(find("GUIDE notion")).toEqual([pool[2]]);
	});
	it("lists nothing for an empty search, and caps at the limit", () => {
		expect(find("   ")).toEqual([]);
		expect(find("n", 1)).toEqual([pool[0]]);
	});
});

describe("isJunk", () => {
	it("flags an unnamed artifact and a link named only by its site", () => {
		expect(isJunk({ source: "artifact", title: "Artifact" })).toBe(true);
		expect(
			isJunk({
				source: "link",
				title: "help.example.com",
				url: "https://help.example.com/hc/en-us/articles/123",
			}),
		).toBe(true);
		expect(
			isJunk({
				source: "link",
				title: "example.com",
				url: "https://www.example.com/",
			}),
		).toBe(true);
	});

	it("keeps named rows, other kinds and links you added", () => {
		expect(isJunk({ source: "artifact", title: "Q3 plan" })).toBe(false);
		expect(
			isJunk({
				source: "link",
				title: "Pricing page",
				url: "https://example.com/pricing",
			}),
		).toBe(false);
		expect(
			isJunk({
				source: "link",
				title: "example.com",
				url: "https://example.com/",
				remove: () => {},
			}),
		).toBe(false);
		expect(
			isJunk({
				source: "doc",
				title: "example.com",
				url: "https://example.com",
			}),
		).toBe(false);
	});
});

describe("artifactId", () => {
	it("is the same for a shared link and claude.ai's own", () => {
		expect(artifactId("https://claude.ai/artifact/aB3?sk=k#page-2")).toBe(
			"aB3",
		);
		expect(artifactId("https://claude.ai/code/artifact/aB3")).toBe("aB3");
		expect(artifactId("https://example.com/aB3")).toBeUndefined();
	});
});
