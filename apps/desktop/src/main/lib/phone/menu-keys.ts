import { z } from "zod";

const MENU_KEYS = new Set(["\r", "\t", "\x1b", "\x1b[A", "\x1b[B"]);

/**
 * The keys a question, plan or menu card answers with: a number, an arrow,
 * Tab, Enter, Esc, or a line of typed text - no other control keys.
 */
export const menuKeys = z
	.array(
		z
			.string()
			.min(1)
			.max(4_000)
			.refine(
				(key) =>
					MENU_KEYS.has(key) ||
					/^\d{1,2}$/.test(key) ||
					// biome-ignore lint/suspicious/noControlCharactersInRegex: typed text has none
					!/[\x00-\x1f\x7f]/.test(key),
			),
	)
	.min(1)
	.max(60);

/** The bytes a named key types. A digit types itself. */
const RAW_KEYS: Record<string, string> = {
	enter: "\r",
	esc: "\x1b",
	up: "\x1b[A",
	down: "\x1b[B",
	"ctrl-c": "\x03",
};

/**
 * One key by name, for a prompt Claude draws as a menu and for the phone's
 * Terminal view: Enter, Esc, an arrow, Ctrl+C, a digit. A name outside this
 * list is refused, so nothing else reaches the terminal this way.
 */
export const menuKey = z.enum([
	"enter",
	"esc",
	"1",
	"2",
	"3",
	"up",
	"down",
	"ctrl-c",
]);
export const rawKey = (key: z.infer<typeof menuKey>) => RAW_KEYS[key] ?? key;

/**
 * A terminal's screen for the phone's Terminal view: every row as it is
 * drawn, without the padding at each row's end or the empty rows under the
 * last one.
 */
export const terminalText = (screen: string) =>
	screen
		.split("\n")
		.map((line) => line.trimEnd())
		.join("\n")
		.trimEnd();
