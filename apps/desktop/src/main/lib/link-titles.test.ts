import { describe, expect, it } from "bun:test";
import {
	mayFetchTitle,
	namesOnlySite,
	titleOfHtml,
	titleOfPost,
} from "./link-titles";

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

describe("titleOfPost", () => {
	it("names a post by its author and words, without its links", () => {
		const html =
			'<blockquote><p lang="en">Ship it &amp; see<br>now <a href="https://t.co/a">https://t.co/a</a></p>&mdash; Alex</blockquote>';
		expect(titleOfPost({ author_name: "Alex", html })).toBe(
			"Alex: Ship it & see now",
		);
		expect(titleOfPost({ author_name: "Alex" })).toBe("Post by Alex on X");
		expect(titleOfPost({})).toBeNull();
		expect(titleOfHtml("<title>X</title>")).toBeNull();
	});
});

describe("namesOnlySite", () => {
	it("tells an app's one title from a page's own", () => {
		const url = "https://console.acme.com/users/7";
		expect(namesOnlySite("Acme Console", url)).toBe(true);
		expect(namesOnlySite("Acme Console: Alex", url)).toBe(false);
		expect(namesOnlySite("Acme", "https://acme.com/")).toBe(false);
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
