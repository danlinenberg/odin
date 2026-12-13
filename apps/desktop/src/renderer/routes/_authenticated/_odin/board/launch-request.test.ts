import { describe, expect, test } from "bun:test";
import { buildIssuePrompt, buildReviewPrompt } from "../feed-prompts";
import { launchRequest } from "./launch-request";

describe("launchRequest on a feed task's notes", () => {
	test("folds a Jira or PR task's notes to the ticket or PR, without Odin's phases", () => {
		expect(
			launchRequest(buildIssuePrompt("PAY-1", "https://j/PAY-1", "Fix it")),
		).toBe("This task is Jira issue PAY-1: Fix it\nTicket: https://j/PAY-1");
		expect(
			launchRequest(
				buildReviewPrompt("https://g/pr/1", "Fix", "o/r", "review"),
			),
		).toBe(
			"Review this pull request: Fix\nPull request: https://g/pr/1\nRepo: o/r\nTitle: Fix",
		);
		expect(
			launchRequest(
				buildReviewPrompt("https://g/i/1", "Hi", "o/r", "mentioned"),
			),
		).toBe("Someone mentioned you here: Hi\nLink: https://g/i/1\nRepo: o/r");
	});
});
