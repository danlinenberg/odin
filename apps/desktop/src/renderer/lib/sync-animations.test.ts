import { expect, test } from "bun:test";
import { syncAnimations } from "./sync-animations";

const animation = (playState: string, iterations: number) =>
	({
		playState,
		startTime: 1234,
		effect: { getTiming: () => ({ iterations }) },
	}) as unknown as Animation;

test("only running endless animations move to the shared clock", () => {
	const spinner = animation("running", Number.POSITIVE_INFINITY);
	const paused = animation("paused", Number.POSITIVE_INFINITY);
	const slideIn = animation("running", 1);
	syncAnimations([spinner, paused, slideIn]);
	expect([spinner, paused, slideIn].map((a) => a.startTime)).toEqual([
		0, 1234, 1234,
	]);
});
