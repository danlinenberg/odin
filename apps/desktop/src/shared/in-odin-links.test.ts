import { describe, expect, it } from "bun:test";
import { isClaudeArtifact, linkSite, opensInOdin } from "./in-odin-links";

describe("opensInOdin", () => {
	it("keeps the task sources' links in Odin", () => {
		for (const url of [
			"https://acme.slack.com/archives/C03E00FMZT4/p1789567345867699",
			"https://app.slack.com/client/T01VC5US6L8/C03E00FMZT4",
			"https://acme.atlassian.net/browse/BUGT-1",
			"https://github.com/danlinenberg/odin/pull/595",
			"https://www.notion.so/acme/Page-abc123",
			"https://app.notion.com/p/3fc9a1b573ff8151895afe27ced0854b",
			"https://mail.google.com/mail/u/0/#inbox/abc",
		]) {
			expect(opensInOdin(url)).toBe(true);
		}
	});

	it("sends everything else to your browser", () => {
		for (const url of [
			"https://www.google.com/search?q=odin",
			"https://docs.google.com/document/d/abc",
			"http://localhost:5173",
			"https://evilgithub.com/x",
			"https://github.com.evil.io/x",
			"mailto:dan@example.com",
			"not a url",
		]) {
			expect(opensInOdin(url)).toBe(false);
		}
	});
});

describe("linkSite", () => {
	it("names the site a link is on, so each can be sent to your browser", () => {
		expect(linkSite("https://acme.slack.com/archives/C1/p1")).toBe("slack");
		expect(linkSite("https://acme.atlassian.net/browse/BUGT-1")).toBe("jira");
		expect(linkSite("https://acme.notion.site/Page")).toBe("notion");
		expect(linkSite("https://app.clickup.com/t/86c1ab2cd")).toBe("clickup");
		expect(linkSite("https://www.google.com")).toBeNull();
	});
});

describe("isClaudeArtifact", () => {
	it("knows a claude.ai artifact's page", () => {
		expect(isClaudeArtifact("https://claude.ai/artifact/abc-123")).toBe(true);
		expect(isClaudeArtifact("https://claude.ai/code/artifact/abc")).toBe(true);
	});

	it("leaves the rest of claude.ai and look-alikes alone", () => {
		for (const url of [
			"https://claude.ai/new",
			"https://claude.ai/artifact/",
			"https://claude.ai.evil.io/artifact/abc",
			"http://claude.ai/artifact/abc",
		])
			expect(isClaudeArtifact(url)).toBe(false);
	});
});
