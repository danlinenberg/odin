import { describe, expect, it } from "bun:test";
import { lockWhileAnswering } from "./menu-lock";

function lock() {
	const states: boolean[] = [];
	return { states, set: (locked: boolean) => void states.push(locked) };
}

describe("lockWhileAnswering", () => {
	it("unlocks after a sent answer, so the same question asked again can be answered", async () => {
		const { states, set } = lock();
		await lockWhileAnswering(async () => true, set, 5);
		expect(states).toEqual([true, false]);
	});

	it("stays locked while the terminal redraws, so a double click answers once", async () => {
		const { states, set } = lock();
		const answering = lockWhileAnswering(async () => true, set, 40);
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(states).toEqual([true]);
		await answering;
		expect(states).toEqual([true, false]);
	});

	it("unlocks at once when the answer was not sent", async () => {
		const { states, set } = lock();
		await lockWhileAnswering(async () => false, set, 60_000);
		expect(states).toEqual([true, false]);
	});
});
