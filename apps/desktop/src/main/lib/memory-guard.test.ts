import { describe, expect, test } from "bun:test";
import {
	findBiggest,
	findOffenders,
	isMemoryLow,
	KILL_BYTES,
	WARN_BYTES,
} from "./memory-guard";

describe("findOffenders", () => {
	const snapshot = {
		byPid: new Map([
			[1, { pid: 1, ppid: 0, cpu: 0, memory: KILL_BYTES + 1 }],
			[2, { pid: 2, ppid: 1, cpu: 0, memory: KILL_BYTES + 1 }],
			[3, { pid: 3, ppid: 1, cpu: 0, memory: WARN_BYTES + 1 }],
			[4, { pid: 4, ppid: 1, cpu: 0, memory: WARN_BYTES - 1 }],
		]),
		childrenOf: new Map(),
	};

	test("warns past WARN, kills past KILL, never kills a spared root", () => {
		expect(findOffenders(snapshot, [1, 2, 3, 4], new Set([1]))).toEqual([
			{ pid: 1, memory: KILL_BYTES + 1, kill: false },
			{ pid: 2, memory: KILL_BYTES + 1, kill: true },
			{ pid: 3, memory: WARN_BYTES + 1, kill: false },
		]);
	});

	test("picks the biggest process past WARN, never a spared one", () => {
		expect(findBiggest(snapshot, [1, 3, 4], new Set([1]))?.pid).toBe(3);
		expect(findBiggest(snapshot, [1, 4], new Set([1]))).toBeUndefined();
	});
});

test("isMemoryLow scales down on a small Mac and stays at 3 GB on a big one", () => {
	const GB = 1024 ** 3;
	expect(isMemoryLow(26, 24 * GB)).toBe(false);
	expect(isMemoryLow(12, 24 * GB)).toBe(true);
	expect(isMemoryLow(20, 8 * GB)).toBe(false);
	expect(isMemoryLow(5, 128 * GB)).toBe(false);
	expect(isMemoryLow(2, 128 * GB)).toBe(true);
});
