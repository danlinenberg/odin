import { describe, expect, test } from "bun:test";
import {
	compactedAtAfter,
	statusAfter,
	stopStatus,
} from "./useAgentHookListener";

describe("stopStatus", () => {
	test("a turn that ended while you were elsewhere is Done", () => {
		expect(stopStatus("working", false)).toBe("review");
	});

	test("a turn you watched end is not news", () => {
		expect(stopStatus("working", true)).toBe("idle");
	});

	test("answering a prompt already engaged you - no Done card for it", () => {
		expect(stopStatus("permission", false)).toBe("idle");
	});
});

describe("compactedAtAfter", () => {
	test("PreCompact marks the conversation compacted", () => {
		expect(compactedAtAfter("Compacting", undefined, 5)).toBe(5);
		expect(compactedAtAfter("Compacting", 2, 5)).toBe(5);
	});

	test("a Start - a prompt or a tool call - drops the mark", () => {
		expect(compactedAtAfter("Start", 2, 5)).toBeUndefined();
	});

	test("every other event leaves it alone", () => {
		for (const eventType of [
			"Stop",
			"PermissionRequest",
			"PendingQuestion",
			"Failed",
		] as const) {
			expect(compactedAtAfter(eventType, 2, 5)).toBe(2);
			expect(compactedAtAfter(eventType, undefined, 5)).toBeUndefined();
		}
	});
});

describe("statusAfter", () => {
	test("a compaction leaves the card where it is: no Stop would bring it back", () => {
		for (const status of [
			"idle",
			"review",
			"permission",
			"failed",
			"working",
			undefined,
		] as const)
			expect(statusAfter("Compacting", status, false)).toBe(status);
	});

	test("the other events say where the card goes", () => {
		expect(statusAfter("Start", "review", false)).toBe("working");
		expect(statusAfter("PermissionRequest", "working", false)).toBe(
			"permission",
		);
		expect(statusAfter("PendingQuestion", "working", false)).toBe("permission");
		expect(statusAfter("Failed", "working", false)).toBe("failed");
		expect(statusAfter("Stop", "working", false)).toBe("review");
		expect(statusAfter("Stop", "working", true)).toBe("idle");
	});
});
