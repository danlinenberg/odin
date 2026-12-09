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

/** One raw key for a prompt Claude draws as a menu: Enter, Esc, a digit. */
export const menuKey = z.enum(["enter", "esc", "1", "2", "3"]);
export const rawKey = (key: z.infer<typeof menuKey>) =>
	({ enter: "\r", esc: "\x1b" })[key as "enter" | "esc"] ?? key;
