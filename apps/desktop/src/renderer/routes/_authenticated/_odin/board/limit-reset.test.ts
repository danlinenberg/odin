import { describe, expect, test } from "bun:test";
import { atResettableLimit, resetsSoon, takeLimitReset } from "./limit-reset";
import type { Tui } from "./rewind";

const RULE = "─".repeat(60);
const FOOT = "  ⏵⏵ bypass permissions on (shift+tab to cycle)";

type View = { title: string; options: string[] } | { says: string };

/** Claude at a limit: `views` are what each Enter brings up, `offered` lists /limit-reset. */
function fakeClaude(views: View[], { offered = true, open = false } = {}) {
	let at = open ? 0 : -1;
	let box = "";
	let row = 0;
	const picked: string[] = [];
	const sent: string[] = [];
	const screen = () => {
		const view = views[at];
		if (view && "options" in view)
			return [
				RULE,
				`  ${view.title}`,
				...view.options.map(
					(option, i) => `  ${i === row ? "❯" : " "} ${i + 1}. ${option}`,
				),
				"  enter to confirm · esc to cancel",
			].join("\n");
		const list = !box
			? ""
			: offered
				? "  /limit-reset   Use an available limit reset and keep working"
				: `  No commands match "${box}"`;
		return `${view?.says ?? "You've hit your weekly limit"}\n${list}\n${RULE}\n❯ ${box}\n${RULE}\n${FOOT}`;
	};
	const tui: Tui = {
		read: async () => screen(),
		sleep: async () => {},
		write: async (data) => {
			const view = views[at];
			if (data === "\x15") box = "";
			else if (data === "\x1b[B") row++;
			else if (data === "\x1b[A") row--;
			else if (data === "\x1b") at = views.length;
			else if (data === "\r") {
				if (view && "options" in view) picked.push(view.options[row] ?? "");
				else sent.push(box);
				at++;
				box = "";
				row = 0;
			} else box = data;
		},
	};
	return { tui, picked, sent, box: () => box };
}

const CONFIRM = {
	title: "Use a weekly reset?",
	options: ["No, keep it", "Yes, use my weekly reset"],
};
const USED = { says: "Reset used · 1 left" };
const LIMIT_MENU = "What do you want to do?";

describe("takeLimitReset", () => {
	test("confirms the reset Claude offers", async () => {
		const claude = fakeClaude([CONFIRM, USED]);
		expect(await takeLimitReset(claude.tui)).toBe(true);
		expect(claude.sent).toEqual(["/limit-reset"]);
		expect(claude.picked).toEqual(["Yes, use my weekly reset"]);
	});
	test("picks one that helps when there are several", async () => {
		const claude = fakeClaude([
			{
				title: "Which reset do you want to use?",
				options: [
					"Fable reset · doesn't refill the limit you've reached",
					"Weekly reset",
				],
			},
			CONFIRM,
			USED,
		]);
		expect(await takeLimitReset(claude.tui)).toBe(true);
		expect(claude.picked).toEqual(["Weekly reset", "Yes, use my weekly reset"]);
	});
	test("takes it from the limit menu when that is already open", async () => {
		const claude = fakeClaude(
			[
				{
					title: LIMIT_MENU,
					options: [
						"Stop and wait for limit to reset",
						"Reset your 5-hour limit now",
					],
				},
				{ says: "5-hour limit reset · next reset available Jan 3" },
			],
			{ open: true },
		);
		expect(await takeLimitReset(claude.tui)).toBe(true);
		expect(claude.picked).toEqual(["Reset your 5-hour limit now"]);
	});
	test("no offer: nothing is sent and the box is left empty", async () => {
		const claude = fakeClaude([], { offered: false });
		expect(await takeLimitReset(claude.tui)).toBe(false);
		expect(claude.sent).toEqual([]);
		expect(claude.box()).toBe("");
	});
	test("a limit menu without an offer is left open", async () => {
		const options = [
			"Wait here, then continue automatically when the limit resets",
			"Stop and wait for limit to reset",
		];
		const claude = fakeClaude([{ title: LIMIT_MENU, options }], { open: true });
		expect(await takeLimitReset(claude.tui)).toBe(false);
		expect(claude.picked).toEqual([]);
		expect(await claude.tui.read()).toContain(LIMIT_MENU);
	});
	test("never spends one while there is usage left", async () => {
		const claude = fakeClaude([
			{ ...CONFIRM, title: "You still have 40% of your weekly limit left" },
		]);
		expect(await takeLimitReset(claude.tui)).toBe(false);
		expect(claude.picked).toEqual([]);
	});
	test("a reset that failed is not one", async () => {
		const claude = fakeClaude([
			CONFIRM,
			{ says: "Couldn't reset your limits · nothing was used" },
		]);
		expect(await takeLimitReset(claude.tui)).toBe(false);
	});
});

test("atResettableLimit: a plan limit, not a spend limit or another reply", () => {
	const says = (text: string, role = "assistant") =>
		atResettableLimit({ role, text });
	expect(says("You've hit your weekly limit · resets 9am")).toBe(true);
	expect(says("You've hit your individual spend limit")).toBe(false);
	expect(says("Done.")).toBe(false);
	expect(says("You've hit your weekly limit", "user")).toBe(false);
});

test("resetsSoon: every full window is back within half an hour", () => {
	const now = Date.parse("2026-01-01T12:00:00Z");
	const full = (resetsAt: string) => ({ percent: 100, resetsAt });
	const soon = full("2026-01-01T12:20:00Z");
	expect(resetsSoon([soon, { percent: 80, resetsAt: null }], now)).toBe(true);
	expect(resetsSoon([soon, full("2026-01-03T12:00:00Z")], now)).toBe(false);
	expect(resetsSoon([null, null], now)).toBe(false);
});
