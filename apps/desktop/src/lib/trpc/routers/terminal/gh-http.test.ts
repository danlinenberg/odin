import { describe, expect, test } from "bun:test";
import { ghOverHttp, PR_STATE_FIELDS } from "./gh-http";
import { pullRequestState } from "./pr-state";

const URL = "https://github.com/acme/web-server/pull/6409";
const VIEW = ["pr", "view", URL, "--json", PR_STATE_FIELDS];
const token = async () => "tok";
const answers = (body: unknown, status = 200) =>
	(async () => Response.json(body, { status })) as unknown as typeof fetch;
const pr = (hasNextPage = false) => ({
	data: {
		repository: {
			pullRequest: {
				state: "OPEN",
				title: "Fix the thing",
				reviewDecision: null,
				author: { __typename: "Bot", login: "renovate" },
				latestReviews: {
					nodes: [{ state: "APPROVED", author: { login: "alex" } }],
				},
				commits: {
					nodes: [
						{
							commit: {
								statusCheckRollup: {
									contexts: {
										pageInfo: { hasNextPage },
										nodes: [
											{
												name: "test",
												status: "COMPLETED",
												conclusion: "SUCCESS",
												checkSuite: {
													workflowRun: { workflow: { name: "CI" } },
												},
											},
											{ context: "terrateam apply", state: "PENDING" },
											{ name: "lint", status: "IN_PROGRESS", checkSuite: null },
										],
									},
								},
							},
						},
					],
				},
			},
		},
	},
});

describe("ghOverHttp", () => {
	test("a PR's state reads the same as from gh pr view", async () => {
		const status = await pullRequestState(URL, async (args) => {
			const answer = await ghOverHttp(args, token, answers(pr()));
			if (!answer) throw new Error("gh auth status failed");
			return answer;
		});
		expect(status).toMatchObject({
			state: "OPEN",
			approved: true,
			author: "app/renovate",
			passed: 1,
			pending: ["lint"],
			awaiting: ["terrateam apply"],
		});
	});

	test("leaves to gh: other commands, no token, no response, a second page of checks", async () => {
		const down = (async () => {
			throw new TypeError("fetch failed");
		}) as unknown as typeof fetch;
		const ok = answers(pr());
		expect(await ghOverHttp(["pr", "close", URL], token, ok)).toBeNull();
		expect(
			await ghOverHttp(["api", "repos/a/b", "--jq", ".id"], token, ok),
		).toBeNull();
		expect(await ghOverHttp(VIEW, async () => null, ok)).toBeNull();
		expect(await ghOverHttp(VIEW, token, down)).toBeNull();
		expect(await ghOverHttp(VIEW, token, answers(pr(true)))).toBeNull();
	});

	test("throws when GitHub refuses, so the next account is tried", async () => {
		const error = {
			errors: [{ message: "Could not resolve to a Repository" }],
		};
		await expect(ghOverHttp(VIEW, token, answers(error))).rejects.toThrow(
			"Could not resolve",
		);
		await expect(
			ghOverHttp(["api", "repos/a/b/pulls/1"], token, answers({}, 404)),
		).rejects.toThrow("HTTP 404");
	});
});
