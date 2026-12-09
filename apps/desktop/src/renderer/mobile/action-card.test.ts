import { expect, test } from "bun:test";
import { moveButton } from "./action-card";

test("Move can be tapped only while nothing is under way and the Mac is there", () => {
	expect(moveButton("idle")).toEqual({
		label: "Move to my Mac",
		disabled: false,
	});
	expect(moveButton("needsMac")).toEqual({
		label: "Move to my Mac - needs your Mac",
		disabled: true,
	});
	expect(moveButton("moving").disabled).toBe(true);
	expect(moveButton("moved")).toEqual({
		label: "Moved to your Mac",
		disabled: true,
	});
});
