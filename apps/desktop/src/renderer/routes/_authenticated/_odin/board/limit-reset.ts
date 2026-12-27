import { LIMIT_HIT_RE } from "shared/limit-hit";
import { inputBoxEmpty, odinScreenStatus } from "shared/odin-screen-status";
import { pickOption, type Tui, until } from "./rewind";
import { parseScreenMenu, type ScreenMenu } from "./screen-menu";

const COMMAND = "/limit-reset";
const ESC = "\x1b";
/** A reset this close comes by itself: a free one is worth more later. */
const SOON_MS = 30 * 60_000;

/** The last reply is a usage limit a reset can lift: never your own spend limit. */
export function atResettableLimit(
	lastReply: { role: string; text: string } | undefined,
): boolean {
	return (
		lastReply?.role === "assistant" &&
		LIMIT_HIT_RE.test(lastReply.text) &&
		!/\bspend limit\b/i.test(lastReply.text)
	);
}

/** Every used-up window resets by itself within half an hour. */
export function resetsSoon(
	windows: ({ percent: number; resetsAt: string | null } | null)[],
	now: number,
): boolean {
	const full = windows.filter((w) => w && w.percent >= 100);
	return (
		full.length > 0 &&
		full.every((w) => w?.resetsAt && Date.parse(w.resetsAt) - now < SOON_MS)
	);
}

/** The row that uses a reset, not one that waits for the limit's own or can't be used. */
function resetOption(menu: ScreenMenu): number {
	// "You still have 40% of your limit left · use your reset anyway?"
	if (/still have/i.test(menu.title)) return -1;
	return menu.options.findIndex(
		(option) =>
			/\breset\b/i.test(option) &&
			!/\bwait\b|limit to reset|^no\b|\bkeep it\b|can[’']t|doesn[’']t|once you reach/i.test(
				option,
			),
	);
}

const count = (screen: string, re: RegExp) =>
	screen.match(new RegExp(re, "gi"))?.length ?? 0;
const FAILED =
	/nothing was used|no reset to use|couldn[’']t (?:reset|confirm)|reset can[’']t be used|isn[’']t available|unknown command/;
const DONE = /limit reset ·|reset used ·|continuing now/;

/**
 * Uses a free limit reset through Claude's own menus. Claude Code has
 * /limit-reset only while its server offers this account one, so a command
 * list without it means no offer, and nothing is sent. Every step is read off
 * the screen before the next key. True when the limit was reset.
 */
export async function takeLimitReset(tui: Tui): Promise<boolean> {
	let before = await tui.read();
	const fresh = (text: string, re: RegExp) =>
		count(text, re) > count(before, re);
	const settled = (text: string) =>
		!!parseScreenMenu(text) ||
		fresh(text, FAILED) ||
		fresh(text, DONE) ||
		odinScreenStatus(text) === "working";

	let menu = parseScreenMenu(before);
	if (!menu) {
		if (odinScreenStatus(before) !== "review" || !inputBoxEmpty(before))
			return false;
		await tui.write(COMMAND);
		// Its row in the command list has a description; the input box doesn't.
		const listed = await until(tui, (text) =>
			/No commands match|^\s*(?:❯\s*)?\/limit-reset[ \t]+\S/m.test(text),
		);
		if (!listed || /No commands match/.test(listed)) {
			await tui.write("\x15");
			return false;
		}
		await tui.write("\r");
		const screen = await until(tui, settled, 20_000);
		if (!screen) return false;
		menu = parseScreenMenu(screen);
		if (!menu) return !fresh(screen, FAILED);
	} else if (resetOption(menu) < 0) return false; // The limit menu, no offer.

	// Which reset, then "Use it?": Claude asks one or both.
	for (let step = 0; step < 3; step++) {
		const target = resetOption(menu);
		if (target < 0) {
			await tui.write(ESC);
			return false;
		}
		before = await tui.read();
		if (!(await pickOption(tui, menu, target))) return false;
		const drawn = (m: ScreenMenu) => `${m.title}\n${m.options.join("\n")}`;
		const asked = drawn(menu);
		const screen = await until(
			tui,
			(text) => {
				const next = parseScreenMenu(text);
				return next ? drawn(next) !== asked : settled(text);
			},
			20_000,
		);
		// Confirmed, and no word of a failure: take it as used.
		if (!screen) return !parseScreenMenu(await tui.read());
		menu = parseScreenMenu(screen);
		if (!menu) return !fresh(screen, FAILED);
	}
	return false;
}
