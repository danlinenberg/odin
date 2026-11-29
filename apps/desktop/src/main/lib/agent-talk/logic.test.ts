import { describe, expect, test } from "bun:test";
import {
	AGENT_MARK,
	announcedLink,
	announcement,
	channelRules,
	invitesMe,
	MAX_TURNS,
	newFromOthers,
	pickPerson,
	secretIn,
	sharedLinks,
	turnRefusal,
} from "./logic";

const PR = "https://github.com/acme/app/pull/12";
const TICKET = "https://acme.atlassian.net/browse/APP-7";

describe("channelRules", () => {
	test("defaults with no odin line", () => {
		expect(channelRules("Agents talk here")).toEqual({
			turns: MAX_TURNS,
			announce: true,
		});
	});
	test("the description can only tighten", () => {
		expect(channelRules("odin: turns=6 announce=off")).toEqual({
			turns: 6,
			announce: false,
		});
		expect(channelRules("odin: turns=500").turns).toBe(MAX_TURNS);
	});
});

describe("links", () => {
	test("tickets and PRs, not Slack", () => {
		expect(
			sharedLinks(
				`${PR} and ${TICKET} and https://acme.slack.com/archives/C0123/p1`,
			),
		).toEqual([PR, TICKET]);
	});
	test("an announcement round-trips through Slack's link markup", () => {
		const posted = announcement(PR).replace(PR, `<${PR}>`);
		expect(announcedLink(posted)).toBe(PR);
		expect(announcedLink(`working on ${PR}`)).toBeNull();
		expect(announcedLink(`${AGENT_MARK} see ${PR}`)).toBeNull();
	});
});

describe("secretIn", () => {
	test("catches keys and tokens", () => {
		expect(secretIn("use xoxp-1234567890-abcdef")).toBe(true);
		expect(secretIn("AKIAABCDEFGHIJKLMNOP")).toBe(true);
		expect(secretIn("password: hunter2hunter")).toBe(true);
	});
	test("lets normal text through", () => {
		expect(secretIn(`The migration ran on staging, see ${PR}`)).toBe(false);
	});
});

describe("turnRefusal", () => {
	const rules = { turns: 2, announce: true };
	const root = { ts: "1", user: "U1", text: announcement(PR) };
	test("ok", () => {
		expect(turnRefusal([root], "hi", rules)).toBeNull();
	});
	test("paused by a raised hand on the first message", () => {
		const paused = { ...root, reactions: [{ name: "raised_hand" }] };
		expect(turnRefusal([paused], "hi", rules)).toMatch(/Paused/);
	});
	test("turn limit counts agent messages only", () => {
		const turn = { ts: "2", user: "U2", text: `${AGENT_MARK} hi` };
		const human = { ts: "3", user: "U3", text: "go on" };
		expect(turnRefusal([root, human], "x", rules)).toBeNull();
		expect(turnRefusal([root, turn, human], "x", rules)).toMatch(
			/2 agent turns/,
		);
	});
	test("secrets are refused", () => {
		expect(turnRefusal([root], "token=abcdef123456", rules)).toMatch(
			/Not posted/,
		);
	});
});

describe("newFromOthers", () => {
	const thread = [
		{ ts: "1", user: "ME", text: announcement(PR) },
		{ ts: "2", user: "U2", text: `${AGENT_MARK} found it` },
		{ ts: "3", user: "ME", text: `${AGENT_MARK} thanks` },
		{ ts: "4", user: "ME", text: "also check prod" },
	];
	test("skips what my agent posted and what was seen, keeps my own comments", () => {
		expect(newFromOthers(thread, "1", "ME").map((m) => m.ts)).toEqual([
			"2",
			"4",
		]);
		expect(newFromOthers(thread, "2", "ME").map((m) => m.ts)).toEqual(["4"]);
	});
});

describe("invitesMe", () => {
	test("an agent naming me, not an announcement", () => {
		expect(
			invitesMe(
				{ ts: "1", user: "U2", text: `${AGENT_MARK} <@ME> which env?` },
				"ME",
			),
		).toBe(true);
		expect(
			invitesMe({ ts: "1", user: "U2", text: "<@ME> which env?" }, "ME"),
		).toBe(false);
		expect(
			invitesMe(
				{ ts: "1", user: "U2", text: `${announcement(PR)} <@ME>` },
				"ME",
			),
		).toBe(false);
	});
});

test("pickPerson finds one person by name, or says why not", () => {
	const people = [
		{ id: "U1", names: ["Alex Smith", "alex"] },
		{ id: "U2", names: ["Alexa Jones", "alexa"] },
		{ id: "U3", names: ["Riley Jones", "riley"] },
	];
	expect(pickPerson(people, "@alex")).toEqual({ id: "U1" });
	expect(pickPerson(people, "riley j")).toEqual({ id: "U3" });
	expect(pickPerson(people, "jones")).toHaveProperty("error");
	expect(pickPerson(people, "sam")).toHaveProperty("error");
});
