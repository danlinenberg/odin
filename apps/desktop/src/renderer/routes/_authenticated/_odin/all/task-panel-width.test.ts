import { describe, expect, test } from "bun:test";
import {
	clampTaskPanelWidth,
	DEFAULT_TASK_PANEL_W,
	loadTaskPanelWidth,
	MIN_TASK_PANEL_W,
	saveTaskPanelWidth,
} from "./task-panel-width";

function memoryStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() {
			return map.size;
		},
		clear: () => map.clear(),
		getItem: (key) => map.get(key) ?? null,
		key: (index) => [...map.keys()][index] ?? null,
		removeItem: (key) => map.delete(key),
		setItem: (key, value) => map.set(key, value),
	};
}

describe("task panel width", () => {
	test("defaults until dragged, then keeps the dragged width", () => {
		const storage = memoryStorage();
		expect(loadTaskPanelWidth(storage)).toBe(DEFAULT_TASK_PANEL_W);
		saveTaskPanelWidth(storage, 600);
		expect(loadTaskPanelWidth(storage)).toBe(600);
	});

	test("never under the minimum, and leaves the list room", () => {
		expect(clampTaskPanelWidth(100)).toBe(MIN_TASK_PANEL_W);
		expect(clampTaskPanelWidth(1500, 1200)).toBe(880);
		expect(clampTaskPanelWidth(500, 500)).toBe(MIN_TASK_PANEL_W);
		expect(clampTaskPanelWidth(Number.NaN)).toBe(DEFAULT_TASK_PANEL_W);
	});
});
