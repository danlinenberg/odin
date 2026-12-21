import { describe, expect, it } from "bun:test";
import { plainChromeUserAgent } from "./in-app-browser-user-agent";

describe("plainChromeUserAgent", () => {
	it("is Chrome's, with only the major version and no Electron", () => {
		const ua = plainChromeUserAgent("144.0.7559.60");
		expect(ua).toContain("Chrome/144.0.0.0 Safari/537.36");
		expect(ua).not.toMatch(/Electron|Odin/);
	});
});
