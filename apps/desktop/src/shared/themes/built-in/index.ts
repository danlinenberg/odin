import type { Theme } from "../types";
import { darkTheme } from "./ember";
import { greyTheme } from "./grey";
import { lightTheme } from "./light";
import { molokaiTheme } from "./molokai";
import { monokaiTheme } from "./monokai";
/**
 * All built-in themes
 */
export const builtInThemes: Theme[] = [
	darkTheme,
	greyTheme,
	lightTheme,
	monokaiTheme,
	molokaiTheme,
];

/**
 * What a new install starts with, and what a missing theme falls back to
 */
export const DEFAULT_THEME_ID = "dark";

/**
 * Get a built-in theme by ID
 */
export function getBuiltInTheme(id: string): Theme | undefined {
	return builtInThemes.find((theme) => theme.id === id);
}

// Re-export individual themes
export { darkTheme, greyTheme, lightTheme, molokaiTheme, monokaiTheme };
