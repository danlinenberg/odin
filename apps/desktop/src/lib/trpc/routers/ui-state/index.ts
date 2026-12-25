import { TRPCError } from "@trpc/server";
import { appState } from "main/lib/app-state";
import type { TabsState, ThemeState } from "main/lib/app-state/schemas";
import { rememberCardTitles } from "main/lib/card-titles";
import { GROUP_COLORS } from "shared/session-group";
import { z } from "zod";
import { publicProcedure, router } from "../..";

// Full disks and permission walls on the user's state file are their
// environment, not bugs.
async function writeAppState(): Promise<void> {
	try {
		await appState.write();
	} catch (error) {
		const errno = (error as NodeJS.ErrnoException | null)?.code;
		if (errno === "ENOSPC" || errno === "EACCES" || errno === "EPERM") {
			throw new TRPCError({
				code: errno === "ENOSPC" ? "PRECONDITION_FAILED" : "FORBIDDEN",
				message: error instanceof Error ? error.message : String(error),
			});
		}
		throw error;
	}
}

/**
 * Zod schema for FileViewerState persistence.
 * Note: initialLine/initialColumn from shared/tabs-types.ts are intentionally
 * omitted as they are transient (applied once on open, not persisted).
 */
const fileViewerStateSchema = z.object({
	filePath: z.string(),
	viewMode: z.enum(["rendered", "raw", "diff"]),
	isPinned: z.boolean(),
	diffLayout: z.enum(["inline", "side-by-side"]),
	diffCategory: z
		.enum(["against-base", "committed", "staged", "unstaged"])
		.optional(),
	commitHash: z.string().optional(),
	oldPath: z.string().optional(),
});

const chatLaunchConfigSchema = z.object({
	initialPrompt: z.string().optional(),
	metadata: z
		.object({
			model: z.string().optional(),
		})
		.optional(),
	retryCount: z.number().int().min(0).optional(),
});

/**
 * Zod schema for Pane
 */
export const paneSchema = z.object({
	id: z.string(),
	tabId: z.string(),
	type: z.enum([
		"terminal",
		"webview",
		"file-viewer",
		"chat",
		"devtools",
		"comment",
	]),
	name: z.string(),
	// User/auto title override - was being stripped on persist, so tab titles
	// reverted to the shell prompt after a restart.
	userTitle: z.string().optional(),
	isNew: z.boolean().optional(),
	status: z
		.enum(["idle", "working", "permission", "review", "failed"])
		.optional(),
	// Board lifecycle flags - without these in the schema they were stripped on
	// persist, so "Done" (completed) didn't survive a refresh and the session
	// reappeared in Idle.
	completed: z.boolean().optional(),
	interrupted: z.boolean().optional(),
	// Claude conversation id for Resume - must be in the schema or zod strips it.
	claudeSessionId: z.string().optional(),
	// Odin task metadata - must be listed or zod strips it on persist.
	odinTaskTitle: z.string().optional(),
	odinContact: z.string().optional(),
	odinBrief: z.string().optional(),
	odinPageId: z.string().optional(),
	odinSource: z.enum(["slack", "reactions", "jira", "pr", "notion"]).optional(),
	odinTags: z.array(z.string()).optional(),
	odinRemote: z.string().optional(),
	odinLocalWhy: z.string().optional(),
	odinStarred: z.boolean().optional(),
	odinKeepAwake: z.boolean().optional(),
	odinSlackSend: z.boolean().optional(),
	odinPriority: z.enum(["high", "medium", "low"]).optional(),
	odinGroup: z
		.object({
			name: z.string(),
			color: z.enum(GROUP_COLORS),
			leader: z.boolean().optional(),
			notify: z.union([z.boolean(), z.literal("ask")]).optional(),
		})
		.optional(),
	odinAutoTagged: z.boolean().optional(),
	odinAutoTitled: z.boolean().optional(),
	odinParked: z.boolean().optional(),
	odinStatusAt: z.number().optional(),
	odinCompactedAt: z.number().optional(),
	odinClosedIn: z
		.enum(["idle", "working", "permission", "review", "failed"])
		.optional(),
	odinExitCause: z.string().optional(),
	// A launch held back by the capacity gate - the command to run when it
	// clears. Persisted so a queued task survives a restart.
	odinQueued: z
		.object({
			command: z.string(),
			reason: z.string(),
			prompt: z.string().optional(),
			remote: z
				.object({
					pane: z.string(),
					repoPath: z.string().nullable(),
					claudeArgs: z.string(),
					prompt: z.string().nullable(),
					fresh: z.boolean().optional(),
				})
				.optional(),
		})
		.optional(),
	// The session's shell pane, so the drawer's Terminal reattaches after a restart.
	odinShellPaneId: z.string().optional(),
	odinNamedShells: z.record(z.string(), z.string()).optional(),
	odinAgentRun: z.boolean().optional(),
	// The profile that launched the session. Stripped here, every session fell
	// back to "default" on the next persist and left the profile it belonged to.
	odinProfile: z.string().optional(),
	// The launch checkout - the one-agent-per-checkout gate keys on it.
	odinCwd: z.string().optional(),
	initialCwd: z.string().optional(),
	url: z.string().optional(),
	cwd: z.string().nullable().optional(),
	cwdConfirmed: z.boolean().optional(),
	fileViewer: fileViewerStateSchema.optional(),
	chat: z
		.object({
			sessionId: z.string().nullable(),
			launchConfig: chatLaunchConfigSchema.nullable().optional(),
		})
		.optional(),
	browser: z
		.object({
			currentUrl: z.string(),
			history: z.array(
				z.object({
					url: z.string(),
					title: z.string(),
					timestamp: z.number(),
					faviconUrl: z.string().optional(),
				}),
			),
			historyIndex: z.number(),
			isLoading: z.boolean(),
			viewport: z
				.object({
					name: z.string(),
					width: z.number(),
					height: z.number(),
				})
				.nullable()
				.optional(),
		})
		.optional(),
	devtools: z
		.object({
			targetPaneId: z.string(),
		})
		.optional(),
	comment: z
		.object({
			commentId: z.string(),
			authorLogin: z.string(),
			avatarUrl: z.string().optional(),
			body: z.string(),
			url: z.string().optional(),
			path: z.string().optional(),
			line: z.number().optional(),
		})
		.optional(),
	workspaceRun: z
		.object({
			workspaceId: z.string(),
			state: z.enum(["running", "stopped-by-user", "stopped-by-exit"]),
		})
		.optional(),
});

/**
 * Zod schema for MosaicNode<string> (recursive tree structure for pane layouts)
 */
type MosaicNode =
	| string
	| {
			direction: "row" | "column";
			first: MosaicNode;
			second: MosaicNode;
			splitPercentage?: number;
	  };
const mosaicNodeSchema: z.ZodType<MosaicNode> = z.lazy(() =>
	z.union([
		z.string(), // Leaf node (paneId)
		z.object({
			direction: z.enum(["row", "column"]),
			first: mosaicNodeSchema,
			second: mosaicNodeSchema,
			splitPercentage: z.number().optional(),
		}),
	]),
);

/**
 * Zod schema for Tab (extends BaseTab with layout)
 */
const tabSchema = z.object({
	id: z.string(),
	name: z.string(),
	userTitle: z.string().optional(),
	workspaceId: z.string(),
	createdAt: z.number(),
	layout: mosaicNodeSchema,
});

/**
 * Zod schema for TabsState
 */
const tabsStateSchema = z.object({
	tabs: z.array(tabSchema),
	panes: z.record(z.string(), paneSchema),
	activeTabIds: z.record(z.string(), z.string().nullable()),
	focusedPaneIds: z.record(z.string(), z.string()),
	tabHistoryStacks: z.record(z.string(), z.array(z.string())),
});

/**
 * Zod schema for UI colors
 */
const uiColorsSchema = z.object({
	background: z.string(),
	foreground: z.string(),
	card: z.string(),
	cardForeground: z.string(),
	popover: z.string(),
	popoverForeground: z.string(),
	primary: z.string(),
	primaryForeground: z.string(),
	secondary: z.string(),
	secondaryForeground: z.string(),
	muted: z.string(),
	mutedForeground: z.string(),
	accent: z.string(),
	accentForeground: z.string(),
	tertiary: z.string(),
	tertiaryActive: z.string(),
	destructive: z.string(),
	destructiveForeground: z.string(),
	border: z.string(),
	input: z.string(),
	ring: z.string(),
	sidebar: z.string(),
	sidebarForeground: z.string(),
	sidebarPrimary: z.string(),
	sidebarPrimaryForeground: z.string(),
	sidebarAccent: z.string(),
	sidebarAccentForeground: z.string(),
	sidebarBorder: z.string(),
	sidebarRing: z.string(),
	chart1: z.string(),
	chart2: z.string(),
	chart3: z.string(),
	chart4: z.string(),
	chart5: z.string(),
	highlightMatch: z.string(),
	highlightActive: z.string(),
	highlight: z.string().optional(),
	highlightForeground: z.string().optional(),
});

/**
 * Zod schema for terminal colors
 */
const terminalColorsSchema = z.object({
	background: z.string(),
	foreground: z.string(),
	cursor: z.string(),
	cursorAccent: z.string().optional(),
	selectionBackground: z.string().optional(),
	selectionForeground: z.string().optional(),
	black: z.string(),
	red: z.string(),
	green: z.string(),
	yellow: z.string(),
	blue: z.string(),
	magenta: z.string(),
	cyan: z.string(),
	white: z.string(),
	brightBlack: z.string(),
	brightRed: z.string(),
	brightGreen: z.string(),
	brightYellow: z.string(),
	brightBlue: z.string(),
	brightMagenta: z.string(),
	brightCyan: z.string(),
	brightWhite: z.string(),
});

/**
 * Zod schema for editor/diff color + syntax overrides (Theme.editor).
 *
 * Persisted faithfully via record() so imported custom themes keep their
 * editor/diff syntax colors across reloads. Omitting this previously stripped
 * `editor` on save (Zod drops unknown keys), so on reload getEditorTheme fell
 * back to the derived terminal palette and diff/editor syntax lost its theme.
 */
const editorThemeSchema = z.object({
	colors: z.record(z.string(), z.string()).optional(),
	syntax: z.record(z.string(), z.string()).optional(),
});

/**
 * Zod schema for Theme
 */
const themeSchema = z.object({
	id: z.string(),
	name: z.string(),
	author: z.string().optional(),
	version: z.string().optional(),
	description: z.string().optional(),
	type: z.enum(["dark", "light"]),
	ui: uiColorsSchema,
	terminal: terminalColorsSchema,
	editor: editorThemeSchema.optional(),
	isBuiltIn: z.boolean().optional(),
	isCustom: z.boolean().optional(),
});

/**
 * Zod schema for ThemeState
 */
const themeStateSchema = z.object({
	activeThemeId: z.string(),
	customThemes: z.array(themeSchema),
	systemLightThemeId: z.string().optional(),
	systemDarkThemeId: z.string().optional(),
});

/**
 * UI State router - manages tabs and theme persistence via lowdb
 */
export const createUiStateRouter = () => {
	return router({
		// Tabs state procedures
		tabs: router({
			get: publicProcedure.query((): TabsState => {
				return appState.data.tabsState;
			}),

			set: publicProcedure
				.input(tabsStateSchema)
				.mutation(async ({ input }) => {
					appState.data.tabsState = input;
					await writeAppState();
					rememberCardTitles(input.panes);
					return { success: true };
				}),
		}),

		// Theme state procedures
		theme: router({
			get: publicProcedure.query((): ThemeState => {
				return appState.data.themeState;
			}),

			set: publicProcedure
				.input(themeStateSchema)
				.mutation(async ({ input }) => {
					appState.data.themeState = input;
					await writeAppState();
					return { success: true };
				}),
		}),

		// Legacy hotkeys state (read-only, for one-time migration to localStorage)
		hotkeys: router({
			get: publicProcedure.query(() => {
				return appState.data.hotkeysState;
			}),
		}),
	});
};
