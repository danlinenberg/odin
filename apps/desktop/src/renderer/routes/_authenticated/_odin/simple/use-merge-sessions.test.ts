import { describe, expect, it } from "bun:test";
import { placeOfMerge } from "./use-merge-sessions";

describe("placeOfMerge", () => {
	it("stays where all the sessions ran", () => {
		expect(
			placeOfMerge([{ odinRemote: "host-1" }, { odinRemote: "host-1" }]),
		).toEqual({ onHost: true, onHostName: "host-1" });
		expect(placeOfMerge([{}, {}])).toEqual({ onHost: false });
	});

	it("goes where new sessions go when they ran in several places", () => {
		expect(
			placeOfMerge([{ odinRemote: "host-1" }, { odinRemote: "host-2" }]),
		).toEqual({});
		expect(placeOfMerge([{ odinRemote: "host-1" }, {}])).toEqual({});
	});
});
