import { describe, expect, it } from "bun:test";
import {
	addressToUrl,
	backFromSignIn,
	finishSignIn,
	openInOdin,
	slackAppUrl,
	slackThread,
	slackWebClientUrl,
	startSignIn,
	useInAppBrowser,
} from "./in-app-browser";

describe("openInOdin", () => {
	it("opens a site off the list, even with links sent to your own browser", () => {
		useInAppBrowser.setState({ external: true });
		openInOdin("https://console.example.com/project");
		expect(useInAppBrowser.getState().url).toBe(
			"https://console.example.com/project",
		);
		openInOdin("https://acme.slack.com/archives/C0123/p1700000000123456");
		expect(useInAppBrowser.getState().url).toBe(
			"https://acme.slack.com/messages/C0123/p1700000000123456",
		);
		useInAppBrowser.setState({ external: false, url: null });
	});
});

describe("a sign-in a session waits for", () => {
	const needed = "https://console.example.com/project";

	it("is over when the page is back from the site that signs you in", () => {
		let told = 0;
		startSignIn(needed, () => told++);
		expect(useInAppBrowser.getState().url).toBe(needed);
		// The site itself, before it sends you off, is not a sign-in.
		expect(backFromSignIn(needed)).toBe(false);
		expect(backFromSignIn("https://accounts.example.net/login")).toBe(false);
		expect(backFromSignIn("https://accounts.example.net/code")).toBe(false);
		expect(backFromSignIn("https://console.example.com/home")).toBe(true);
		finishSignIn();
		finishSignIn();
		expect(told).toBe(1);
		expect(useInAppBrowser.getState().url).toBeNull();
	});

	it("tells nobody once the panel was closed", () => {
		let told = 0;
		startSignIn(needed, () => told++);
		useInAppBrowser.setState({ url: null, signIn: null });
		expect(backFromSignIn(needed)).toBe(false);
		finishSignIn();
		expect(told).toBe(0);
	});
});

describe("slackThread", () => {
	it("reads a reply's thread off its link", () => {
		expect(
			slackThread(
				"https://acme.slack.com/messages/C03E00FMZT4/p1789567345867699?thread_ts=1789548841.970539&cid=C03E00FMZT4",
			),
		).toEqual({
			workspace: "acme",
			channel: "C03E00FMZT4",
			threadTs: "1789548841.970539",
			replyTs: "1789567345.867699",
		});
	});

	it("takes a message without thread_ts as the head of its own thread", () => {
		expect(
			slackThread(
				"https://acme.slack.com/archives/D0ARNCW6DN1/p1790165128883119",
			),
		).toEqual({
			workspace: "acme",
			channel: "D0ARNCW6DN1",
			threadTs: "1790165128.883119",
			replyTs: "1790165128.883119",
		});
	});

	it("is null for a link that isn't a message", () => {
		for (const url of [
			"https://acme.slack.com/messages/C03E00FMZT4/",
			"https://app.slack.com/client/T01VC5US6L8/C03E00FMZT4",
			"https://acme.atlassian.net/browse/BUGT-1",
		]) {
			expect(slackThread(url)).toBeNull();
		}
	});
});

describe("slackWebClientUrl", () => {
	it("sends a Slack archive link to the web client, thread and all", () => {
		expect(
			slackWebClientUrl(
				"https://acme.slack.com/archives/C03E00FMZT4/p1789567345867699?thread_ts=1789548841.970539&cid=C03E00FMZT4",
			),
		).toBe(
			"https://acme.slack.com/messages/C03E00FMZT4/p1789567345867699?thread_ts=1789548841.970539&cid=C03E00FMZT4",
		);
	});

	it("leaves every other link alone", () => {
		for (const url of [
			"https://app.slack.com/client/T01VC5US6L8/C03E00FMZT4",
			"https://github.com/org/repo/archives/main",
			"https://acme.atlassian.net/browse/BUGT-1",
		]) {
			expect(slackWebClientUrl(url)).toBe(url);
		}
	});
});

describe("slackAppUrl", () => {
	const page = "https://app.slack.com/client/T0123/C0123";

	it("opens the channel the page is on", () => {
		expect(slackAppUrl(page, page)).toBe("slack://channel?team=T0123&id=C0123");
	});

	it("opens the message you came for, while its channel is still shown", () => {
		const link =
			"https://acme.slack.com/archives/C0123/p1700000000123456?thread_ts=1690000000.000100";
		expect(slackAppUrl(page, link)).toBe(
			"slack://channel?team=T0123&id=C0123&message=1700000000.123456&thread_ts=1690000000.000100",
		);
		expect(slackAppUrl("https://app.slack.com/client/T0123/D0456", link)).toBe(
			"slack://channel?team=T0123&id=D0456",
		);
	});

	it("has nothing for a page that is no Slack conversation", () => {
		expect(slackAppUrl("https://github.com/acme/app", page)).toBeNull();
		expect(slackAppUrl("https://acme.slack.com/signin", page)).toBeNull();
	});
});

describe("addressToUrl", () => {
	it("loads a web address as typed", () => {
		expect(addressToUrl("https://my.1password.com/signin")).toBe(
			"https://my.1password.com/signin",
		);
		expect(addressToUrl("  http://example.com  ")).toBe("http://example.com");
	});

	it("puts https in front of a bare host", () => {
		expect(addressToUrl("github.com/danlinenberg/odin")).toBe(
			"https://github.com/danlinenberg/odin",
		);
		expect(addressToUrl("my.1password.com")).toBe("https://my.1password.com");
	});

	it("opens localhost over http", () => {
		expect(addressToUrl("localhost:3000/x")).toBe("http://localhost:3000/x");
	});

	it("searches Google for anything else", () => {
		expect(addressToUrl("1password extension")).toBe(
			"https://www.google.com/search?q=1password%20extension",
		);
		expect(addressToUrl("odin")).toBe("https://www.google.com/search?q=odin");
	});

	it("loads nothing for blank input", () => {
		expect(addressToUrl("   ")).toBeNull();
	});
});
