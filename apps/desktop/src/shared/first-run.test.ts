import { describe, expect, test } from "bun:test";
import {
	type ComputerFacts,
	type FirstRunFacts,
	type FirstRunPlan,
	type FirstRunSeen,
	type FirstTask,
	plan,
	seenFromGettingStarted,
	shortPath,
} from "./first-run";

const NOW = new Date(2026, 5, 15, 12).getTime();
const DAY = 24 * 60 * 60_000;

/** A new computer: nothing on it, Claude signed out. */
const empty: ComputerFacts = {
	claude: "signed-out",
	signIn: { state: "idle", awaitingCode: false },
	git: "ready",
	home: "/Users/me",
	odinFolder: "/Users/me/Odin",
	defaultFolder: null,
	project: null,
	conversation: null,
	connections: 0,
	hasHistory: false,
};
type Given = Partial<ComputerFacts & Omit<FirstRunFacts, "computer">>;
/** `given` on an empty computer; null is one not read yet. */
function facts(given: Given | null, read = given !== null): FirstRunFacts {
	const {
		sessions = 0,
		tasks = 0,
		customClaude = false,
		firstStopped = false,
		isHostOn = false,
		...computer
	} = given ?? {};
	return {
		computer: read ? { ...empty, ...computer } : null,
		sessions,
		tasks,
		customClaude,
		firstStopped,
		isHostOn,
	};
}
const code = {
	defaultFolder: { path: "/Users/me/dev", needsGit: false },
	project: {
		path: "/Users/me/dev/app",
		name: "app",
		at: NOW - DAY,
		onGithub: true,
	},
};
const conversation = {
	sessionId: "s1",
	title: "Fix the login redirect",
	cwd: "/Users/me/dev/app",
	at: NOW - DAY,
	needsGit: true,
};
const codeTask: FirstTask = {
	taskId: "t1",
	base: "/Users/me/dev",
	repo: "/Users/me/dev/app",
	needsGit: true,
};
const notesTask: FirstTask = {
	taskId: "t2",
	base: "/Users/me/Odin",
	needsGit: false,
};

const COMPUTERS: [
	name: string,
	given: Given | null,
	seen: FirstRunSeen | undefined,
	stage: FirstRunPlan["stage"],
	blockers: FirstRunPlan["blockers"],
	offers: string[],
][] = [
	["not read yet", null, undefined, "checking", [], []],
	["empty computer", {}, undefined, "connect", [], []],
	["closed on the connect step", { connections: 1 }, {}, "connect", [], []],
	[
		"a task written on the connect step does not end it",
		{ hasHistory: true, tasks: 1 },
		{ connected: false },
		"connect",
		[],
		[],
	],
	[
		"past the connect step",
		{},
		{ connected: true },
		"welcome",
		["signed-out"],
		["notes"],
	],
	[
		"has code, new to Claude",
		code,
		{ connected: true },
		"welcome",
		["signed-out"],
		["changes", "notes"],
	],
	[
		"uses Claude Code already",
		{ ...code, claude: "signed-in", conversation },
		{ connected: true },
		"welcome",
		[],
		["conversation", "changes", "notes"],
	],
	[
		"an old conversation is not offered",
		{
			claude: "signed-in",
			conversation: { ...conversation, at: NOW - 15 * DAY },
		},
		{ connected: true },
		"welcome",
		[],
		["notes"],
	],
	[
		"no check answered: nothing blocks",
		{ claude: "unknown", git: "unknown" },
		{ connected: true },
		"welcome",
		[],
		["notes"],
	],
	[
		"own Claude command",
		{ customClaude: true },
		{ connected: true },
		"welcome",
		[],
		["notes"],
	],
	[
		"no Git",
		{ ...code, claude: "signed-in", git: "missing" },
		{ connected: true },
		"welcome",
		["git-missing"],
		["changes", "notes"],
	],
	// People who use Odin already see no change.
	["a session on the board", { sessions: 1 }, undefined, "board", [], []],
	["a task", { tasks: 1 }, undefined, "board", [], []],
	["every session is Done", { hasHistory: true }, undefined, "board", [], []],
	[
		"the kept task failed to start",
		{ hasHistory: true, claude: "signed-in" },
		{ first: codeTask },
		"start",
		[],
		[],
	],
	["an account connected", { connections: 1 }, undefined, "board", [], []],
	["accounts unknown", { connections: null }, undefined, "board", [], []],
	["past the first run", {}, { started: true }, "board", [], []],
	["past it, facts not read", null, { started: true }, "board", [], []],
	[
		"the first session stopped",
		{ sessions: 1, firstStopped: true },
		{ started: true, first: { ...codeTask, paneId: "p1" } },
		"board",
		["session-stopped"],
		[],
	],
	// Someone new who connects an account first still gets the welcome screen.
	[
		"new, then connected",
		{ connections: 1 },
		{ connected: true },
		"welcome",
		["signed-out"],
		["notes"],
	],
	// The kept task, also after Odin was closed.
	[
		"waits for the sign-in",
		code,
		{ first: codeTask },
		"waiting",
		["signed-out"],
		[],
	],
	[
		"the link expired",
		{ signIn: { state: "failed", awaitingCode: false } },
		{ first: notesTask },
		"waiting",
		["sign-in-failed"],
		[],
	],
	[
		"signed in after a failed link",
		{ claude: "signed-in", signIn: { state: "failed", awaitingCode: false } },
		{ first: notesTask },
		"start",
		[],
		[],
	],
	["signed in", { claude: "signed-in" }, { first: codeTask }, "start", [], []],
	[
		"sign-in unknown",
		{ claude: "unknown" },
		{ first: codeTask },
		"start",
		[],
		[],
	],
	[
		"waits for Git",
		{ claude: "signed-in", git: "missing" },
		{ first: codeTask },
		"waiting",
		["git-missing"],
		[],
	],
	[
		"runs on the remote computer, so nothing here blocks it",
		{ git: "missing", isHostOn: true },
		{ first: codeTask },
		"start",
		[],
		[],
	],
	[
		"only on this computer, though the remote one is on",
		{ git: "missing", isHostOn: true },
		{ first: { ...codeTask, onlyHere: true } },
		"waiting",
		["signed-out", "git-missing"],
		[],
	],
	[
		"needs no Git",
		{ claude: "signed-in", git: "missing" },
		{ first: notesTask },
		"start",
		[],
		[],
	],
];

describe("plan", () => {
	test("a session on the board needs no facts from the computer", () => {
		expect(plan(facts({ sessions: 1 }, false), undefined, NOW).stage).toBe(
			"board",
		);
	});
	for (const [name, given, seen, stage, blockers, offers] of COMPUTERS)
		test(name, () => {
			const got = plan(facts(given), seen, NOW);
			expect({
				stage: got.stage,
				blockers: got.blockers,
				offers: got.offers.map((offer) => offer.id),
			}).toEqual({ stage, blockers, offers } as never);
		});

	test("a task of the user's own runs where their code is, else in ~/Odin", () => {
		const own = (given: Given) => {
			const got = plan(facts(given), { connected: true }, NOW).own;
			return [got?.base, got?.repo, got?.needsGit];
		};
		expect(own({})).toEqual(["/Users/me/Odin", undefined, false]);
		expect(own(code)).toEqual(["/Users/me/dev", undefined, false]);
		// One checkout right in the home folder.
		expect(
			own({ project: { ...code.project, path: "/Users/me/app" } }),
		).toEqual(["/Users/me/Odin", "/Users/me/app", true]);
	});

	test("a conversation, and code that is not on GitHub, stay on this computer", () => {
		const onlyHere = (onGithub: boolean) =>
			plan(
				facts({ project: { ...code.project, onGithub }, conversation }),
				{ connected: true },
				NOW,
			).offers.map((offer) => !!offer.onlyHere);
		expect(onlyHere(true)).toEqual([true, false, false]);
		expect(onlyHere(false)).toEqual([true, true, false]);
	});

	test("the changes offer says this week only when it was", () => {
		const title = (at: number) =>
			plan(
				facts({ project: { ...code.project, at } }),
				{ connected: true },
				NOW,
			).offers[0]?.title;
		expect(title(NOW - DAY)).toBe("What changed in app this week?");
		expect(title(NOW - 30 * DAY)).toBe("What changed last in app?");
	});
});

test("the Get started card's store converts once, and only a new profile is new", () => {
	const started = { started: true };
	expect(seenFromGettingStarted({ show: false, done: [] })).toEqual(started);
	expect(seenFromGettingStarted({ show: true, done: ["task"] })).toEqual(
		started,
	);
	expect(
		seenFromGettingStarted({ show: true, done: ["connections", "session"] }),
	).toEqual(started);
	expect(seenFromGettingStarted({ show: true, done: [] })).toEqual({});
});

test("paths read from the home folder", () => {
	expect(shortPath("/Users/me/Odin", "/Users/me")).toBe("~/Odin");
	expect(shortPath("C:\\Users\\me\\Odin", "C:\\Users\\me")).toBe("~\\Odin");
	expect(shortPath("/Users/meg/x", "/Users/me")).toBe("/Users/meg/x");
});
