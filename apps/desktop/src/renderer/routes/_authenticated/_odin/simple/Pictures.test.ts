import { expect, test } from "bun:test";
import { splitPictures } from "./Pictures";

const SHOT = "/Users/me/.odin/attachments/1-a.png";
const SHOT_SRC = "odin-attachment://file/1-a.png";

test("a task that is only a screenshot is only a picture", () => {
	expect(splitPictures(SHOT)).toEqual({ words: "", images: [SHOT_SRC] });
});

test("words keep, and the host's copy shows", () => {
	expect(splitPictures("Too wide\n\n/home/me/.odin/files/0-a b.png")).toEqual({
		words: "Too wide",
		images: ["odin-attachment://local/home/me/.odin/files/0-a%20b.png"],
	});
});

test("embedded images show: Markdown, and GitHub's HTML", () => {
	expect(
		splitPictures(
			'Look ![](odin-attachment://file/b.png)\n<img width="8" src="https://example.com/c.png" />',
		),
	).toEqual({
		words: "Look",
		images: ["odin-attachment://file/b.png", "https://example.com/c.png"],
	});
});

test("one that can't be drawn keeps its path, and a link is no file", () => {
	expect(splitPictures(SHOT, new Set([SHOT_SRC]))).toEqual({
		words: SHOT,
		images: [],
	});
	const link = "see https://example.com/home/a.png";
	expect(splitPictures(link)).toEqual({ words: link, images: [] });
});
