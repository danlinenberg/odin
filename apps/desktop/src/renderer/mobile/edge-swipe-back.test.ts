import { describe, expect, it } from "bun:test";
import { flickSpeed, releaseGoesBack } from "./edge-swipe-back";

describe("edge swipe back", () => {
	it("goes back past 35% of the screen, and springs back short of it", () => {
		expect(releaseGoesBack(150, 390, 0)).toBe(true);
		expect(releaseGoesBack(100, 390, 0)).toBe(false);
	});

	it("goes back on a quick flick even when short", () => {
		expect(releaseGoesBack(60, 390, 0.8)).toBe(true);
	});

	it("springs back when flicked back left, however far it went", () => {
		expect(releaseGoesBack(300, 390, -0.8)).toBe(false);
	});

	it("still goes back when the finger rolls back a little as it lets go", () => {
		expect(releaseGoesBack(300, 390, -0.05)).toBe(true);
	});

	it("reads the flick from the last moments of the drag", () => {
		const samples = [
			{ x: 0, time: 0 },
			{ x: 40, time: 100 },
			{ x: 80, time: 140 },
			{ x: 120, time: 180 },
		];
		expect(flickSpeed(samples, 180)).toBe(1);
	});

	it("counts a pause before letting go as no flick", () => {
		const samples = [
			{ x: 0, time: 0 },
			{ x: 60, time: 40 },
			{ x: 100, time: 60 },
		];
		expect(flickSpeed(samples, 400)).toBe(0);
	});
});
