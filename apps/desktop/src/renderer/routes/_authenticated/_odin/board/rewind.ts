import { inputBoxRows } from "shared/odin-screen-status";
import {
	cursorReached,
	menuKeys,
	parseScreenMenu,
	type ScreenMenu,
} from "./screen-menu";

/** The session's terminal: what it shows, and a way to press keys in it. */
export interface Tui {
	read: () => Promise<string>;
	write: (data: string) => Promise<unknown>;
	sleep: (ms: number) => Promise<unknown>;
}

const LIST = /Restore the code and\/or conversation to the point before/;
const CONFIRM = /Restore to the point before you sent this message/;
/** The empty box's placeholder while messages are queued. */
const QUEUE_HINT = "Press up to edit queued messages";
const UP = "\x1b[A";
const ESC = "\x1b";

const squash = (text: string) => text.replace(/\s+/g, "");

/** `shown`, which Claude may cut with "…", is `prompt` (wrapping ignored). */
function isPrompt(shown: string, prompt: string): boolean {
	const text = squash(shown);
	return text.endsWith("…")
		? text.length > 1 && squash(prompt).startsWith(text.slice(0, -1))
		: squash(prompt) === text;
}

/** The message /rewind's list has its cursor on, or null when it isn't drawn. */
export function rewindRow(screen: string): string | null {
	if (!LIST.test(screen)) return null;
	const row = screen.split("\n").findLast((line) => /^\s*❯/.test(line));
	return row ? row.replace(/^\s*❯/, "").trim() : null;
}

/** The message /rewind asks you to confirm: its quoted lines, less its age. */
export function rewindQuote(screen: string): string | null {
	const lines = screen.split("\n");
	const at = lines.findLastIndex((line) => CONFIRM.test(line));
	if (at < 0) return null;
	const quoted: string[] = [];
	for (const line of lines.slice(at + 1)) {
		const match = line.match(/^\s*│(.*)$/);
		if (match) quoted.push(match[1] ?? "");
		else if (quoted.length) break;
	}
	return quoted.slice(0, -1).join("\n").trim();
}

/** The list alone: what is above it on the screen can change by itself. */
const listed = (screen: string) => screen.slice(screen.search(LIST));

export async function until(
	tui: Tui,
	done: (screen: string) => boolean,
	ms = 4_000,
): Promise<string | null> {
	for (let waited = 0; ; waited += 100) {
		const screen = await tui.read();
		if (done(screen)) return screen;
		if (waited >= ms) return null;
		await tui.sleep(100);
	}
}

/** Moves the cursor to `target`, then Enter once the screen shows it there. */
export async function pickOption(
	tui: Tui,
	menu: ScreenMenu,
	target: number,
): Promise<boolean> {
	const [enter, ...arrows] = menuKeys(menu, target).reverse();
	for (const key of arrows) {
		await tui.write(key);
		await tui.sleep(150);
	}
	if (
		!enter ||
		!(await until(tui, (text) => cursorReached(text, menu, target)))
	)
		return false;
	await tui.write(enter);
	return true;
}

/** Ctrl+U empties a row of Claude's input box, Backspace joins the row above. */
async function clearBox(tui: Tui, atLeast = 0): Promise<void> {
	const rows = Math.max(inputBoxRows(await tui.read()), atLeast);
	if (rows > 0) await tui.write(`${"\x15\x7f".repeat(rows)}\x15`);
}

/**
 * Takes the conversation back to before `prompt` with Claude's own /rewind,
 * leaving the files alone and the input box empty. `later` is what you sent
 * after it: the same words sent twice are two rows of the list, newest last.
 * Every step is read off the screen before the next key. False when one didn't
 * show up; the menu is closed again and the conversation is as it was.
 */
export async function rewindTo(
	tui: Tui,
	prompt: string,
	later: string[],
): Promise<boolean> {
	const giveUp = async () => {
		// From the confirm step the first Esc only goes back to the list.
		for (let i = 0; i < 2; i++) {
			const screen = await tui.read();
			if (!LIST.test(screen) && !CONFIRM.test(screen)) break;
			await tui.write(ESC);
			await tui.sleep(400);
		}
		await clearBox(tui);
		return false;
	};
	await clearBox(tui);
	await tui.write("/rewind");
	await tui.sleep(400);
	await tui.write("\r");
	let screen = await until(tui, (text) => LIST.test(text));
	for (let passed = 0; ; ) {
		if (!screen) return giveUp();
		const row = rewindRow(screen);
		if (row && isPrompt(row, prompt)) {
			if (passed === later.filter((text) => isPrompt(row, text)).length) break;
			passed++;
		}
		const before = listed(screen);
		await tui.write(UP);
		// Still there after a second: the top of the list.
		screen = await until(
			tui,
			(text) => LIST.test(text) && listed(text) !== before,
			1_000,
		);
	}
	await tui.write("\r");
	screen = await until(tui, (text) => CONFIRM.test(text));
	const menu = screen && parseScreenMenu(screen);
	const target = menu ? menu.options.indexOf("Restore conversation") : -1;
	const quote = screen && rewindQuote(screen);
	if (!menu || target < 0 || !quote || !isPrompt(quote, prompt))
		return giveUp();
	if (!(await pickOption(tui, menu, target))) return giveUp();
	if (!(await until(tui, (text) => !CONFIRM.test(text) && !LIST.test(text))))
		return giveUp();
	// Claude puts the message back in its box a moment after the menu goes, so
	// one clear can come too early: until the box stays empty.
	const filled = (text: string) => inputBoxRows(text) > 0;
	for (let i = 0; i < 5 && (await until(tui, filled, 1_000)); i++) {
		await clearBox(tui);
		await tui.sleep(200);
	}
	return true;
}

/**
 * Pulls every queued message back out of Claude's queue: Up in an empty box
 * puts them all in it, and the box is emptied.
 */
export async function takeBackQueue(tui: Tui): Promise<void> {
	await clearBox(tui);
	await tui.sleep(100);
	await tui.write(UP);
	await until(tui, (text) => !text.includes(QUEUE_HINT), 2_000);
	await tui.sleep(300);
	// With the queue just taken, Up brought an old message from the history, in
	// a box inputBoxRows doesn't know. Clearing an empty row does nothing.
	await clearBox(tui, 20);
	await tui.sleep(200);
}
