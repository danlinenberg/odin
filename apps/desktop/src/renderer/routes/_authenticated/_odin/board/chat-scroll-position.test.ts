import { expect, test } from "bun:test";
import {
	chatAnchorAt,
	chatAnchorTop,
	saveChatScroll,
	savedChatScroll,
} from "./chat-scroll-position";

const rows = [
	{ id: "a", top: 0, bottom: 100 },
	{ id: "b", top: 110, bottom: 510 },
	{ id: "c", top: 520, bottom: 600 },
];

test("the anchor is the first row in view, and comes back to the same place", () => {
	const anchor = chatAnchorAt(rows, 210);
	expect(anchor).toEqual({ id: "b", part: 0.25 });
	if (!anchor) return;
	expect(chatAnchorTop(rows, anchor)).toBe(210);
	// Earlier turns loaded above and replies landed below since.
	const later = [
		{ id: "z", top: 0, bottom: 300 },
		...rows.map((row) => ({
			...row,
			top: row.top + 310,
			bottom: row.bottom + 310,
		})),
		{ id: "d", top: 920, bottom: 2000 },
	];
	expect(chatAnchorTop(later, anchor)).toBe(520);
});

test("a narrower chat, where the row is twice as tall, opens at the same lines", () => {
	const narrow = [
		{ id: "a", top: 0, bottom: 200 },
		{ id: "b", top: 210, bottom: 1010 },
	];
	expect(chatAnchorTop(narrow, { id: "b", part: 0.25 })).toBe(410);
});

test("in the gap above a row, the anchor is that row, a little before its top", () => {
	expect(chatAnchorAt(rows, 106)).toEqual({ id: "b", part: 0, pixelsAbove: 4 });
});

test("a place above a row holds when that row grows, as a wrench does into its reply", () => {
	const anchor = chatAnchorAt([{ id: "w", top: 800, bottom: 828 }], 500);
	if (!anchor) throw new Error("no anchor");
	expect(chatAnchorTop([{ id: "w", top: 800, bottom: 1200 }], anchor)).toBe(
		500,
	);
});

test("a row that is not loaded gives no position, and no rows no anchor", () => {
	expect(chatAnchorTop(rows, { id: "gone", part: 0.5 })).toBeNull();
	expect(chatAnchorAt([], 0)).toBeNull();
});

test("a position is kept per session, and leaving at the bottom clears it", () => {
	saveChatScroll("one", { id: "b", part: 0.5 });
	expect(savedChatScroll("one")).toEqual({ id: "b", part: 0.5 });
	expect(savedChatScroll("two")).toBeNull();
	saveChatScroll("one", null);
	expect(savedChatScroll("one")).toBeNull();
});
