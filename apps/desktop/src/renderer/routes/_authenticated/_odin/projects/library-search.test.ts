import { describe, expect, it } from "bun:test";
import { findLibraryItems } from "./library-search";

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
