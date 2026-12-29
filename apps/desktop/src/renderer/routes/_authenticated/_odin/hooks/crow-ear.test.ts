import { expect, test } from "bun:test";
import { speechDetector, turnOver } from "./crow-ear";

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

test("your turn lasts while you talk, even when the words stand still", () => {
	expect(turnOver("Add a bit more of", 100, 5_000)).toBe(false);
	expect(turnOver("Add a bit more of", 1_900, 5_000)).toBe(false);
	expect(turnOver("Add a bit more of", 2_000, 5_000)).toBe(true);
	// The words still come in: you are not done, however quiet you speak.
	expect(turnOver("Add a bit more of", 5_000, 500)).toBe(false);
	expect(turnOver("Add another slide.", 1_500, 1_500)).toBe(true);
});

test("without a microphone, or in a loud room, a longer pause ends your turn", () => {
	expect(turnOver("Add another slide.", null, 2_900)).toBe(false);
	expect(turnOver("Add another slide.", null, 3_000)).toBe(true);
	expect(turnOver("Add another slide.", 0, 8_000)).toBe(true);
	expect(turnOver("", 0, 29_000)).toBe(false);
	expect(turnOver("", null, 30_000)).toBe(true);
});
