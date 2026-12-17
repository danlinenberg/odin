import { describe, expect, it } from "bun:test";
import { mayFetchTitle, titleOfHtml } from "./link-titles";

describe("titleOfHtml", () => {
	it("takes og:title over <title>, and decodes entities", () => {
		expect(
			titleOfHtml(
				'<head><title>Site</title><meta property="og:title" content="Fix the login &amp; timeout"></head>',
			),
		).toBe("Fix the login & timeout");
		expect(titleOfHtml("<title>\n  Pricing &#8211; Acme </title>")).toBe(
			"Pricing – Acme",
		);
	});
	it("names nothing for a sign-in or error page", () => {
		expect(titleOfHtml("<title>Sign in to Acme</title>")).toBeNull();
		expect(titleOfHtml("<title>Datadog: Log In</title>")).toBeNull();
		expect(titleOfHtml("<title>Page not found</title>")).toBeNull();
		expect(titleOfHtml("<title>Error</title>")).toBeNull();
		expect(titleOfHtml("<title>Error handling in Go</title>")).toBe(
			"Error handling in Go",
		);
		expect(titleOfHtml("<p>no head</p>")).toBeNull();
	});
});

describe("mayFetchTitle", () => {
	it("reads plain https pages only, never a link a visit could act on", () => {
		expect(mayFetchTitle("https://example.com/docs/pricing")).toBe(true);
		expect(mayFetchTitle("http://example.com/docs")).toBe(false);
		expect(mayFetchTitle("https://example.com/unsubscribe?u=1")).toBe(false);
		expect(mayFetchTitle("https://example.com/x?token=abc")).toBe(false);
		expect(mayFetchTitle("not a url")).toBe(false);
	});
});
