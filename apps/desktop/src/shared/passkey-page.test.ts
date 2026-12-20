import { describe, expect, it } from "bun:test";
import { isGooglePasskeyPage } from "./passkey-page";

describe("isGooglePasskeyPage", () => {
	it("matches Google's passkey challenge", () => {
		expect(
			isGooglePasskeyPage(
				"https://accounts.google.com/v3/signin/challenge/pk?TL=abc&flowName=GlifWebSignIn",
			),
		).toBe(true);
		expect(
			isGooglePasskeyPage("https://accounts.google.com/signin/v2/challenge/pk"),
		).toBe(true);
	});

	it("leaves other sign-in steps and sites alone", () => {
		expect(
			isGooglePasskeyPage(
				"https://accounts.google.com/v3/signin/challenge/pwd",
			),
		).toBe(false);
		expect(
			isGooglePasskeyPage("https://accounts.google.com/v3/signin/identifier"),
		).toBe(false);
		expect(
			isGooglePasskeyPage("https://evil.com/accounts.google.com/challenge/pk"),
		).toBe(false);
	});
});
