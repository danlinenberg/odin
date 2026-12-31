import type { Theme } from "../types";

/**
 * Grey theme - the default for a new install. Neutral surfaces, white for the
 * main thing to do, and colour only for a state. What isn't a surface (status
 * hues, links, flat buttons) is under data-theme="grey" in globals.css and the
 * `grey:` classes in pill.ts.
 */
export const greyTheme: Theme = {
	id: "grey",
	name: "Odin Grey",
	author: "Odin",
	type: "dark",
	isBuiltIn: true,

	ui: {
		background: "#1a1a1a",
		foreground: "#f3f3f3",
		card: "#292929",
		cardForeground: "#f3f3f3",
		popover: "#363636",
		popoverForeground: "#f3f3f3",

		primary: "#f0f0f0",
		primaryForeground: "#1c1c1c",

		secondary: "#474747",
		secondaryForeground: "#f3f3f3",

		// 4.5:1+ on every surface, the quiet button (secondary) included
		muted: "#474747",
		mutedForeground: "#b8b8b8",

		accent: "#404040",
		accentForeground: "#f3f3f3",

		tertiary: "#0f0f0f",
		tertiaryActive: "#292929",

		destructive: "#ff9daf",
		destructiveForeground: "#1c1c1c",

		border: "#3f3f3f",
		input: "#5c5c5c",
		ring: "#f3f3f3",

		sidebar: "#0f0f0f",
		sidebarForeground: "#f3f3f3",
		sidebarPrimary: "#f0f0f0",
		sidebarPrimaryForeground: "#1c1c1c",
		sidebarAccent: "#292929",
		sidebarAccentForeground: "#f3f3f3",
		sidebarBorder: "#3f3f3f",
		sidebarRing: "#f3f3f3",

		chart1: "#c9c9c9",
		chart2: "#74b6ff",
		chart3: "#5fdca4",
		chart4: "#ffc25c",
		chart5: "#ff9daf",

		highlightMatch: "rgba(255, 194, 92, 0.25)",
		highlightActive: "rgba(255, 194, 92, 0.5)",

		highlight: "#ffc25c",
		highlightForeground: "#1c1c1c",
	},

	terminal: {
		background: "#1a1a1a",
		foreground: "#f3f3f3",
		cursor: "#f3f3f3",
		cursorAccent: "#1a1a1a",
		selectionBackground: "rgba(116, 182, 255, 0.3)",

		black: "#292929",
		red: "#ff8a9b",
		green: "#5fdca4",
		yellow: "#ffc25c",
		blue: "#74b6ff",
		magenta: "#d0b0ff",
		cyan: "#6adbe2",
		white: "#f3f3f3",

		brightBlack: "#8c8c8c",
		brightRed: "#ff9daf",
		brightGreen: "#8aeabf",
		brightYellow: "#ffd58c",
		brightBlue: "#9dccff",
		brightMagenta: "#e0ccff",
		brightCyan: "#96e8ed",
		brightWhite: "#ffffff",
	},

	editor: {
		syntax: {
			comment: "#a0a0a0",
		},
	},
};
