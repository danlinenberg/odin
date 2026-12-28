import { expect, test } from "bun:test";
import { speechDetector } from "./crow-ear";

const feed = (levels: number[]) => {
	const isSpeech = speechDetector();
	return levels.findIndex((level) => isSpeech(level));
};
const times = (n: number, level: number) => Array<number>(n).fill(level);

test("speech is heard within half a second, a click or a cough is not", () => {
	expect(feed([...times(20, 0.002), ...times(10, 0.1)])).toBe(25);
	expect(
		feed([...times(20, 0.002), ...times(3, 0.3), ...times(20, 0.002)]),
	).toBe(-1);
});

test("a steady noise is the room, not speech", () => {
	expect(feed(times(200, 0.015))).toBe(-1);
	// Louder than that noise is still speech.
	expect(feed([...times(100, 0.015), ...times(10, 0.1)])).toBe(105);
});
