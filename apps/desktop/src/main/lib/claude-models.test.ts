import { expect, test } from "bun:test";
import { parseModelNames } from "./claude-models";

test("parseModelNames reads the menu's names by alias, without More models", () => {
	const reply = JSON.stringify({
		type: "control_response",
		response: {
			subtype: "success",
			response: {
				models: [
					{ value: "opus", displayName: "Opus 5.6" },
					{ value: "haiku", displayName: "Haiku 5.5" },
					{
						value: "claude-opus-5-5",
						displayName: "Opus 5.5",
						overflow: true,
					},
				],
			},
		},
	});
	expect(parseModelNames(`{"type":"system"}\n${reply}\n`)).toEqual({
		opus: "Opus 5.6",
		haiku: "Haiku 5.5",
	});
	expect(parseModelNames("")).toEqual({});
});
