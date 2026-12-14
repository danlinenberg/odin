import { describe, expect, test } from "bun:test";
import { partText } from "./gmail-imap";
import {
	type GmailProfile,
	gmailService,
	pickGmailProfiles,
} from "./gmail-service";

const profiles: GmailProfile[] = [
	{ profile: "Work", address: "alex@acme.example.com", password: "work-pw" },
	{ profile: "Private", address: "alex@example.com", password: "home-pw" },
];

const email = {
	subject: "Lift passes",
	from: "Riley Jones <riley@example.com>",
	id: null,
	body: "<html><body><p>Two&nbsp;passes</p></body></html>",
	receivedAt: "2026-01-02T10:00:00.000Z",
};

describe("pickGmailProfiles", () => {
	test("no profile reads them all; a name or an address reads one", () => {
		expect(pickGmailProfiles(profiles)).toEqual(profiles);
		expect(pickGmailProfiles(profiles, " private ")).toEqual([profiles[1]]);
		expect(pickGmailProfiles(profiles, "ALEX@acme.example.com")).toEqual([
			profiles[0],
		]);
		expect(pickGmailProfiles(profiles, "nobody")).toEqual([]);
	});
});

describe("gmailService", () => {
	test("a signed-out profile says so, the other still answers, and no password leaks", async () => {
		const answer = await gmailService(
			"from:riley",
			undefined,
			10,
			profiles,
			async ({ password }) => {
				if (password === "work-pw")
					throw new Error(
						"[AUTHENTICATIONFAILED] Invalid credentials (Failure)",
					);
				return [email];
			},
		);
		const [work, home] = JSON.parse(answer);
		expect(work.error).toContain("signed out - Reconnect");
		expect(work.error).toContain("Work");
		expect(work.emails).toBeUndefined();
		expect(home.emails).toEqual([{ ...email, body: "Two passes" }]);
		expect(answer).not.toContain("-pw");
	});

	test("an unknown profile names the ones there are; another failure keeps Gmail's words", async () => {
		const never = async () => {
			throw new Error("Gmail didn't answer in time");
		};
		expect(await gmailService("x", "Ski", 10, profiles, never)).toContain(
			"Work (alex@acme.example.com) or Private (alex@example.com)",
		);
		const [one] = JSON.parse(
			await gmailService("x", "work", 10, profiles, never),
		);
		expect(one.error).toBe("Gmail didn't answer in time");
		expect(await gmailService(" ", undefined, 10, profiles, never)).toContain(
			"Need path",
		);
	});
});

describe("partText", () => {
	test("a multipart first part gives its first leaf, decoded", () => {
		const raw =
			'--b1\r\nContent-Type: text/plain; charset="utf-8"\r\nContent-Transfer-Encoding: base64\r\n\r\naGVsbG8=\r\n--b1\r\nContent-Type: text/html\r\n\r\n<p>hello</p>\r\n--b1--';
		expect(
			partText('Content-Type: multipart/alternative; boundary="b1"', raw),
		).toBe("hello");
		expect(partText("Content-Type: text/plain", "plain")).toBe("plain");
	});
});
