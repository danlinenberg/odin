import { expect, test } from "bun:test";
import {
	failedChecks,
	failedEntries,
	failsOnBase,
	failureReason,
	logExcerpt,
	onlyNeedsApproval,
	reasonLine,
} from "./ci-failures";

const line = (text: string) =>
	`app\tRun bun run smoke\t2026-10-29T08:27:07.0038430Z ${text}`;

test("the excerpt keeps the lines around the error, without prefixes", () => {
	const raw = [
		"ok   boots",
		"ok   rail",
		"ok   tasks",
		"ok   settings",
		"ok   profiles",
		"FAIL the drawer opens",
		"##[group]noise",
		"\u001b[31m1 flow(s) broken\u001b[0m",
	]
		.map(line)
		.join("\n");
	expect(logExcerpt(raw)).toBe(
		"ok   settings\nok   profiles\nFAIL the drawer opens\n1 flow(s) broken",
	);
});

test("an empty log has no excerpt", () => {
	expect(logExcerpt("")).toBeNull();
});

test("only the newest run of a check counts", () => {
	expect(
		failedEntries([
			{ name: "test", conclusion: "FAILURE", startedAt: "1" },
			{ name: "test", conclusion: "SUCCESS", startedAt: "2" },
			{ name: "lint", conclusion: "FAILURE", startedAt: "1" },
			{ name: "old", conclusion: "CANCELLED", startedAt: "1" },
		]).map((e) => e.name),
	).toEqual(["lint"]);
});

test("an Actions job's failed log is read, a bot's check gets its link", async () => {
	const calls: string[][] = [];
	const exec = async (args: string[]) => {
		calls.push(args);
		if (args[0] === "pr")
			return {
				stdout: JSON.stringify({
					statusCheckRollup: [
						{
							name: "test",
							conclusion: "FAILURE",
							detailsUrl: "https://github.com/o/r/actions/runs/11/job/22",
						},
						{ context: "bot", state: "ERROR", targetUrl: "https://bot.dev/1" },
					],
				}),
			};
		return { stdout: "test\tstep\t2026-10-29T08:00:00Z error: boom" };
	};
	const checks = await failedChecks("https://github.com/o/r/pull/7", exec);
	expect(checks).toEqual([
		{
			name: "test",
			link: "https://github.com/o/r/actions/runs/11/job/22",
			log: "error: boom",
		},
		{ name: "bot", link: "https://bot.dev/1", log: null },
	]);
	expect(calls[1]).toEqual([
		"run",
		"view",
		"11",
		"--job",
		"22",
		"--log-failed",
		"-R",
		"o/r",
	]);
});

test("the reason is one clean line, and UNKNOWN is none", () => {
	expect(
		reasonLine("The schema file is **out of date** [regenerate | skip].\nmore"),
	).toBe("The schema file is out of date regenerate skip");
	expect(reasonLine("UNKNOWN")).toBeNull();
	expect(reasonLine("")).toBeNull();
});

test("the reason is asked once per PR head, from the failed logs", async () => {
	const exec = async (args: string[]) =>
		args[0] === "pr"
			? {
					stdout: JSON.stringify({
						statusCheckRollup: [
							{
								name: "e2e",
								conclusion: "FAILURE",
								detailsUrl: "https://github.com/o/r/actions/runs/11/job/22",
							},
						],
					}),
				}
			: { stdout: "e2e\tstep\t2026-10-29T08:00:00Z error: schema drift" };
	const prompts: string[] = [];
	const ask = async (prompt: string) => {
		prompts.push(prompt);
		return "The schema file is out of date: regenerate it.";
	};
	const url = "https://github.com/o/r/pull/8";
	const why = await failureReason(url, "abc", ask, exec);
	expect(why).toBe("The schema file is out of date: regenerate it");
	expect(prompts[0]).toContain("--- e2e ---\nerror: schema drift");
	expect(await failureReason(url, "abc", ask, exec)).toBe(why);
	expect(prompts).toHaveLength(1);
});

test("no log to read: nothing is asked", async () => {
	const exec = async () => ({
		stdout: JSON.stringify({
			statusCheckRollup: [
				{ context: "bot", state: "FAILURE", targetUrl: "https://bot.dev/1" },
			],
		}),
	});
	const ask = async () => {
		throw new Error("asked");
	};
	expect(
		await failureReason("https://github.com/o/r/pull/9", "abc", ask, exec),
	).toBeNull();
});

test("a job that also failed in its workflow's latest base-branch run is on the base", async () => {
	const calls: string[][] = [];
	const exec = (jobs: string) => async (args: string[]) => {
		calls.push(args);
		const path = args[1] ?? "";
		if (path === "repos/o/r/actions/runs/11") return { stdout: "5\n" };
		if (path.startsWith("repos/o/r/actions/workflows/5/runs?branch=main"))
			return { stdout: "99\n" };
		if (path.startsWith("repos/o/r/actions/runs/99/jobs"))
			return { stdout: jobs };
		throw new Error(`unexpected ${args.join(" ")}`);
	};
	expect(
		await failsOnBase(
			"o/r",
			"11",
			"Run pr agent",
			"main",
			exec("Run pr agent\tfailure\n"),
		),
	).toBe(true);
	expect(
		await failsOnBase(
			"o/r",
			"11",
			"Run pr agent",
			"main",
			exec("Run pr agent\tsuccess\n"),
		),
	).toBe(false);
	expect(
		await failsOnBase(
			"o/r",
			"11",
			"test",
			"main",
			exec("Run pr agent\tfailure\n"),
		),
	).toBe(false);
});

test("a job only needs an approval when that is all its errors say", async () => {
	const says = (errors: string) =>
		onlyNeedsApproval("o/r", "22", async (args) => {
			expect(args[1]).toStartWith("repos/o/r/check-runs/22/annotations");
			return { stdout: errors };
		});
	expect(
		await says("Needs an approval from an engineer before it can merge.\n"),
	).toBe(true);
	expect(
		await says(
			"Requires 2 more approvals\nProcess completed with exit code 1.\n",
		),
	).toBe(true);
	expect(
		await says("These files are out of scope:\n- a.ts\nNeeds an approval.\n"),
	).toBe(false);
	expect(await says("Process completed with exit code 1.\n")).toBe(false);
	expect(await says("Tests need to pass before approval\n")).toBe(false);
	expect(await says("Waiting for approval from a code owner\n")).toBe(true);
	expect(await says("expected approval to be true\n")).toBe(false);
	expect(await says("")).toBe(false);
});
