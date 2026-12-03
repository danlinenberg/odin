import type {
	HotkeyCategory,
	HotkeyDefinition,
	Platform,
	PlatformKey,
	ShortcutBinding,
} from "./types";

interface HotkeyRegistryDefinition {
	key: PlatformKey;
	label: string;
	category: HotkeyCategory;
	description?: string;
}

function detectPlatform(): Platform {
	if (typeof navigator === "undefined") return "mac";
	const p = navigator.platform.toLowerCase();
	if (p.includes("mac")) return "mac";
	if (p.includes("win")) return "windows";
	return "linux";
}

export const PLATFORM: Platform = detectPlatform();

/**
 * Mark a printable chord as logical so it follows the labeled key on
 * non-US layouts (e.g. on QWERTZ ⌘Z fires on the key printed "Z" - physical
 * KeyY - instead of physical KeyZ). Honored when `adaptiveLayoutEnabled`
 * is on; falls through to the original chord otherwise (matching physical
 * dispatch). Use bare strings only for chords whose terminal token is a
 * named key (arrows, Enter, Escape, F1–F12, …) - those are layout-stable
 * and `defaultModeForChord` classifies them as "named" automatically.
 */
const L = (chord: string): ShortcutBinding => ({
	version: 2,
	mode: "logical",
	chord,
});

// ---------------------------------------------------------------------------
// Hotkey definitions
// ---------------------------------------------------------------------------

export const HOTKEYS_REGISTRY = {
	// Odin's own shortcuts - a bare key per tab in the shell's rail, plus quick
	// capture. These are the only ones the settings page lists (see
	// settings/keyboard/page.tsx).
	ODIN_BOARD: {
		key: { mac: L("d"), windows: L("d"), linux: L("d") },
		label: "Dev Board",
		category: "Navigation",
		description: "Open the Dev Board",
	},
	ODIN_ALL: {
		key: { mac: L("a"), windows: L("a"), linux: L("a") },
		label: "All",
		category: "Navigation",
		description: "Open every feed at once",
	},
	ODIN_AUTOMATIONS: {
		key: { mac: L("c"), windows: L("c"), linux: L("c") },
		label: "Automations",
		category: "Navigation",
		description: "Open the tasks that run on a cron schedule",
	},
	ODIN_REVIEW: {
		key: { mac: L("r"), windows: L("r"), linux: L("r") },
		label: "Review",
		category: "Navigation",
		description: "Open what the backlog sweep wants dropped",
	},
	ODIN_SLACK: {
		key: { mac: L("s"), windows: L("s"), linux: L("s") },
		label: "Slack",
		category: "Navigation",
		description: "Open my :eyes: Slack reactions",
	},
	ODIN_INSIGHTS: {
		key: { mac: L("i"), windows: L("i"), linux: L("i") },
		label: "Insights",
		category: "Navigation",
		description: "What lands on you and what you do with it",
	},
	ODIN_SESSIONS: {
		key: { mac: L("h"), windows: L("h"), linux: L("h") },
		label: "Done tasks",
		category: "Navigation",
		description:
			"Open Done on Tasks: search finished tasks' sessions and resume one",
	},
	ODIN_TASKS: {
		key: { mac: L("t"), windows: L("t"), linux: L("t") },
		label: "My Tasks",
		category: "Navigation",
		description: "Open my own task list",
	},
	ODIN_JIRA: {
		key: { mac: L("j"), windows: L("j"), linux: L("j") },
		label: "My Jira",
		category: "Navigation",
		description: "Open my Jira issues",
	},
	ODIN_PRS: {
		key: { mac: L("p"), windows: L("p"), linux: L("p") },
		label: "GitHub",
		category: "Navigation",
		description: "Open my pull requests",
	},
	ODIN_NOTION: {
		key: { mac: L("n"), windows: L("n"), linux: L("n") },
		label: "Notion",
		category: "Navigation",
		description: "Open the picked Notion database as tasks",
	},
	// ⌘F, as in every other app. Inside a terminal it stays the terminal's own
	// find (FIND_IN_TERMINAL): the search box doesn't listen in a textarea.
	ODIN_BOARD_SEARCH: {
		key: {
			mac: L("meta+f"),
			windows: L("ctrl+shift+f"),
			linux: L("ctrl+shift+f"),
		},
		label: "Search",
		category: "Navigation",
		description: "Focus the current screen's search box",
	},
	// ⌘F's wider sibling: every feed row and every session, not just this
	// screen. Not ⌘K - that's Clear Terminal. A chord, so it works from a terminal.
	ODIN_SEARCH_ALL: {
		key: {
			mac: L("meta+shift+f"),
			windows: L("ctrl+shift+alt+f"),
			linux: L("ctrl+shift+alt+f"),
		},
		label: "Search All",
		category: "Navigation",
		description: "Search every feed and Dev Board session at once",
	},
	// Off in text boxes and terminals (their own undo); see the Board's useBoardUndo.
	ODIN_BOARD_UNDO: {
		key: {
			mac: L("meta+z"),
			windows: L("ctrl+z"),
			linux: L("ctrl+z"),
		},
		label: "Undo",
		category: "Navigation",
		description: "Undo the last Done or Park on the board",
	},
	// Not a rail key: a modifier chord, so writing a task down still works from
	// inside a terminal or a text box - which is where you think of one.
	ODIN_NEW_TASK: {
		key: {
			mac: L("meta+shift+a"),
			windows: L("ctrl+shift+alt+a"),
			linux: L("ctrl+shift+alt+a"),
		},
		label: "New Task",
		category: "Navigation",
		description: "Write a task down without leaving what you're doing",
	},
	// A chord for the same reason as New Task: the ask comes up mid-session.
	ODIN_ASK_CROW: {
		key: {
			mac: L("meta+shift+i"),
			windows: L("ctrl+shift+alt+i"),
			linux: L("ctrl+shift+alt+i"),
		},
		label: "Ask the raven",
		category: "Navigation",
		description:
			"Odin's raven: give it instructions for Odin, or ask it anything",
	},
	// ⌘L, where a browser's address bar would be.
	ODIN_COPY_LINK: {
		key: {
			mac: L("meta+l"),
			windows: L("ctrl+shift+l"),
			linux: L("ctrl+shift+l"),
		},
		label: "Copy Link",
		category: "Navigation",
		description: "Copy the link of the page open in the in-app browser",
	},

	// Send from a multi-line box (a task, a prompt, a note), where Enter is a newline.
	SUBMIT: {
		key: { mac: "meta+enter", windows: "ctrl+enter", linux: "ctrl+enter" },
		label: "Send",
		category: "Navigation",
		description: "Send a task, prompt or note from its text box",
	},
	// Save in the Diff tab's Edit.
	SAVE_FILE: {
		key: { mac: L("meta+s"), windows: L("ctrl+s"), linux: L("ctrl+s") },
		label: "Save file",
		category: "Navigation",
		description: "Save the file you are editing in a session's Diff tab",
	},
	// Claude Code's own Ctrl+Enter: cut into the running turn instead of queueing.
	CHAT_SEND_NOW: {
		key: { mac: "ctrl+enter", windows: "ctrl+enter", linux: "ctrl+enter" },
		label: "Send now",
		category: "Navigation",
		description: "Send a reply into Claude's running turn, in Chat or Terminal",
	},
	// Esc as inside Claude itself. Unassigned, Esc on the session screen only
	// goes back to the board, as it did before.
	STOP_TURN: {
		key: { mac: "escape", windows: "escape", linux: "escape" },
		label: "Stop the turn",
		category: "Terminal",
		description: "Stop Claude's running turn on the session screen",
	},
	ODIN_SEARCH_ROW_MENU: {
		key: {
			mac: L("meta+k"),
			windows: L("ctrl+shift+alt+k"),
			linux: L("ctrl+shift+alt+k"),
		},
		label: "Search Result Actions",
		category: "Navigation",
		description: "Show the actions for the highlighted Search All result",
	},

	// Navigation
	NAVIGATE_BACK: {
		key: {
			mac: L("meta+bracketleft"),
			windows: L("ctrl+shift+bracketleft"),
			linux: L("ctrl+shift+bracketleft"),
		},
		label: "Navigate Back",
		category: "Navigation",
		description: "Go back to the previous page in history",
	},
	NAVIGATE_FORWARD: {
		key: {
			mac: L("meta+bracketright"),
			windows: L("ctrl+shift+bracketright"),
			linux: L("ctrl+shift+bracketright"),
		},
		label: "Navigate Forward",
		category: "Navigation",
		description: "Go forward to the next page in history",
	},
	QUICK_OPEN: {
		key: {
			mac: L("meta+p"),
			windows: L("ctrl+shift+p"),
			linux: L("ctrl+shift+p"),
		},
		label: "Quick Open File",
		category: "Navigation",
		description: "Search and open files in the current workspace",
	},

	// Workspace switching
	JUMP_TO_WORKSPACE_1: {
		key: {
			mac: L("meta+1"),
			windows: L("ctrl+shift+1"),
			linux: L("ctrl+shift+1"),
		},
		label: "Switch to Workspace 1",
		category: "Workspace",
	},
	JUMP_TO_WORKSPACE_2: {
		key: {
			mac: L("meta+2"),
			windows: L("ctrl+shift+2"),
			linux: L("ctrl+shift+2"),
		},
		label: "Switch to Workspace 2",
		category: "Workspace",
	},
	JUMP_TO_WORKSPACE_3: {
		key: {
			mac: L("meta+3"),
			windows: L("ctrl+shift+3"),
			linux: L("ctrl+shift+3"),
		},
		label: "Switch to Workspace 3",
		category: "Workspace",
	},
	JUMP_TO_WORKSPACE_4: {
		key: {
			mac: L("meta+4"),
			windows: L("ctrl+shift+4"),
			linux: L("ctrl+shift+4"),
		},
		label: "Switch to Workspace 4",
		category: "Workspace",
	},
	JUMP_TO_WORKSPACE_5: {
		key: {
			mac: L("meta+5"),
			windows: L("ctrl+shift+5"),
			linux: L("ctrl+shift+5"),
		},
		label: "Switch to Workspace 5",
		category: "Workspace",
	},
	JUMP_TO_WORKSPACE_6: {
		key: {
			mac: L("meta+6"),
			windows: L("ctrl+shift+6"),
			linux: L("ctrl+shift+6"),
		},
		label: "Switch to Workspace 6",
		category: "Workspace",
	},
	JUMP_TO_WORKSPACE_7: {
		key: {
			mac: L("meta+7"),
			windows: L("ctrl+shift+7"),
			linux: L("ctrl+shift+7"),
		},
		label: "Switch to Workspace 7",
		category: "Workspace",
	},
	JUMP_TO_WORKSPACE_8: {
		key: {
			mac: L("meta+8"),
			windows: L("ctrl+shift+8"),
			linux: L("ctrl+shift+8"),
		},
		label: "Switch to Workspace 8",
		category: "Workspace",
	},
	JUMP_TO_WORKSPACE_9: {
		key: {
			mac: L("meta+9"),
			windows: L("ctrl+shift+9"),
			linux: L("ctrl+shift+9"),
		},
		label: "Switch to Workspace 9",
		category: "Workspace",
	},
	// A chord, so it works from the chat box and the terminal too.
	PREV_SESSION: {
		key: {
			mac: "meta+alt+up",
			windows: "ctrl+shift+alt+up",
			linux: "ctrl+shift+alt+up",
		},
		label: "Previous Session",
		category: "Navigation",
		description: "Open the session above in the drawer's session list",
	},
	// A bare key, like the rail's: off in text boxes and terminals.
	ODIN_OPEN_SESSIONS: {
		key: { mac: L("o"), windows: L("o"), linux: L("o") },
		label: "Open Sessions",
		category: "Navigation",
		description:
			"Open the board's first session in flight, with the session list beside it",
	},
	TOGGLE_BRIEF: {
		key: {
			mac: L("meta+alt+b"),
			windows: L("ctrl+shift+alt+e"),
			linux: L("ctrl+shift+alt+e"),
		},
		label: "Toggle Brief",
		category: "Navigation",
		description: "Open or close the open session's brief beside it",
	},
	TOGGLE_AGENTS: {
		key: { mac: null, windows: null, linux: null },
		label: "Toggle Agents",
		category: "Navigation",
		description: "Open or close the open session's subagents beside it",
	},
	TOGGLE_DIFF: {
		key: { mac: null, windows: null, linux: null },
		label: "Toggle Diff",
		category: "Navigation",
		description: "Open or close what the open session changed beside it",
	},
	TOGGLE_SHELL: {
		key: { mac: null, windows: null, linux: null },
		label: "Toggle Shell",
		category: "Navigation",
		description: "Open or close the open session's shell beside it",
	},
	NEXT_SESSION: {
		key: {
			mac: "meta+alt+down",
			windows: "ctrl+shift+alt+down",
			linux: "ctrl+shift+alt+down",
		},
		label: "Next Session",
		category: "Navigation",
		description: "Open the session below in the drawer's session list",
	},
	TODAY_NEXT: {
		key: { mac: "down", windows: "down", linux: "down" },
		label: "Today: Next Task",
		category: "Navigation",
		description: "Pick the next task on the Today page",
	},
	TODAY_PREV: {
		key: { mac: "up", windows: "up", linux: "up" },
		label: "Today: Previous Task",
		category: "Navigation",
		description: "Pick the previous task on the Today page",
	},
	TODAY_OPEN: {
		key: { mac: "enter", windows: "enter", linux: "enter" },
		label: "Today: Open Task",
		category: "Navigation",
		description: "Open the picked task's session on the Today page",
	},
	PILOT_PEEK: {
		key: { mac: "space", windows: "space", linux: "space" },
		label: "Cockpit: Peek",
		category: "Navigation",
		description:
			"Open the Cockpit card's session beside the card, or close it again",
	},
	PILOT_SKIP: {
		key: { mac: L("x"), windows: L("x"), linux: L("x") },
		label: "Cockpit: Next",
		category: "Navigation",
		description:
			"Move on to the next Cockpit card; this one goes to the end of the queue",
	},
	PILOT_REPLY: {
		key: { mac: L("r"), windows: L("r"), linux: L("r") },
		label: "Cockpit: Reply",
		category: "Navigation",
		description: "Put the cursor in the Cockpit card's reply box",
	},
	CLOSE_WORKSPACE: {
		key: {
			mac: "meta+shift+backspace",
			windows: "ctrl+shift+backspace",
			linux: "ctrl+shift+backspace",
		},
		label: "Close Workspace",
		category: "Workspace",
		description: "Close or delete the current workspace",
	},
	NEW_WORKSPACE: {
		key: {
			mac: L("meta+n"),
			windows: L("ctrl+shift+n"),
			linux: L("ctrl+shift+n"),
		},
		label: "New Workspace",
		category: "Workspace",
		description: "Open the new workspace modal",
	},
	QUICK_CREATE_WORKSPACE: {
		key: {
			mac: L("meta+shift+n"),
			windows: L("ctrl+shift+alt+n"),
			linux: L("ctrl+shift+alt+n"),
		},
		label: "Quick Create Workspace",
		category: "Workspace",
		description: "Quickly create a workspace in the current project",
	},
	RUN_WORKSPACE_COMMAND: {
		key: {
			mac: L("meta+g"),
			windows: L("ctrl+shift+g"),
			linux: L("ctrl+shift+g"),
		},
		label: "Run Workspace Command",
		category: "Workspace",
		description: "Start or stop the workspace run command",
	},
	FOCUS_TASK_SEARCH: {
		key: {
			mac: L("meta+f"),
			windows: L("ctrl+shift+f"),
			linux: L("ctrl+shift+f"),
		},
		label: "Focus Task Search",
		category: "Workspace",
		description: "Focus the search input in the tasks view",
	},
	OPEN_PROJECT: {
		key: {
			mac: L("meta+shift+o"),
			windows: L("ctrl+shift+alt+o"),
			linux: L("ctrl+shift+alt+o"),
		},
		label: "Open Project",
		category: "Workspace",
		description: "Open an existing project folder",
	},
	OPEN_PR: {
		key: {
			mac: L("meta+shift+p"),
			windows: L("ctrl+shift+alt+p"),
			linux: L("ctrl+shift+alt+p"),
		},
		label: "Open Pull Request",
		category: "Workspace",
		description: "Open existing PR or create a new one on GitHub",
	},

	// Layout
	TOGGLE_SIDEBAR: {
		key: {
			mac: L("meta+l"),
			windows: L("ctrl+shift+l"),
			linux: L("ctrl+shift+l"),
		},
		label: "Toggle Changes Tab",
		category: "Layout",
	},
	OPEN_DIFF_VIEWER: {
		key: {
			mac: L("meta+shift+l"),
			windows: L("ctrl+shift+alt+l"),
			linux: L("ctrl+shift+alt+l"),
		},
		label: "Open Diff Viewer",
		category: "Layout",
		description:
			"Open the diff viewer in a new tab, or focus the existing diff viewer",
	},
	TOGGLE_WORKSPACE_SIDEBAR: {
		key: {
			mac: L("meta+b"),
			windows: L("ctrl+shift+b"),
			linux: L("ctrl+shift+b"),
		},
		label: "Toggle Workspaces Sidebar",
		category: "Layout",
	},
	SPLIT_RIGHT: {
		key: {
			mac: L("meta+d"),
			windows: L("ctrl+shift+d"),
			linux: L("ctrl+shift+d"),
		},
		label: "Split Right",
		category: "Layout",
		description: "Split the current pane to the right",
	},
	SPLIT_DOWN: {
		key: {
			mac: L("meta+shift+d"),
			windows: L("ctrl+shift+alt+d"),
			linux: L("ctrl+shift+alt+d"),
		},
		label: "Split Down",
		category: "Layout",
		description: "Split the current pane downward",
	},
	SPLIT_AUTO: {
		key: {
			mac: L("meta+e"),
			windows: L("ctrl+shift+e"),
			linux: L("ctrl+shift+e"),
		},
		label: "Split Pane Auto",
		category: "Layout",
		description: "Split the current pane along its longer side",
	},
	SPLIT_WITH_CHAT: {
		key: {
			mac: L("meta+shift+e"),
			windows: L("ctrl+alt+e"),
			linux: L("ctrl+alt+e"),
		},
		label: "Split with New Chat",
		category: "Layout",
		description: "Split the current pane and open a new chat pane",
	},
	SPLIT_WITH_BROWSER: {
		key: {
			mac: L("meta+shift+s"),
			windows: L("ctrl+shift+alt+s"),
			linux: L("ctrl+shift+alt+s"),
		},
		label: "Split with New Browser",
		category: "Layout",
		description: "Split the current pane and open a new browser pane",
	},
	EQUALIZE_PANE_SPLITS: {
		key: {
			mac: L("meta+shift+0"),
			windows: L("ctrl+shift+0"),
			linux: L("ctrl+shift+0"),
		},
		label: "Equalize Pane Splits",
		category: "Layout",
		description: "Make all panes equal size",
	},
	CLOSE_PANE: {
		key: {
			mac: L("meta+w"),
			windows: L("ctrl+shift+w"),
			linux: L("ctrl+shift+w"),
		},
		label: "Close Pane",
		category: "Layout",
		description: "Close the current pane",
	},

	// Terminal
	FIND_IN_TERMINAL: {
		key: {
			mac: L("meta+f"),
			windows: L("ctrl+shift+f"),
			linux: L("ctrl+shift+f"),
		},
		label: "Find in Terminal",
		category: "Terminal",
		description: "Search text in the active terminal",
	},
	TOGGLE_TERMINAL_RICH_INPUT: {
		key: {
			mac: L("meta+i"),
			// Ctrl+Shift+I is the Electron devtools accelerator; use +M instead.
			windows: L("ctrl+shift+m"),
			linux: L("ctrl+shift+m"),
		},
		label: "Toggle Terminal Rich Input",
		category: "Terminal",
		description: "Open a multiline prompt composer for the active terminal",
	},
	FIND_IN_FILE_VIEWER: {
		key: {
			mac: L("meta+f"),
			windows: L("ctrl+shift+f"),
			linux: L("ctrl+shift+f"),
		},
		label: "Find in File Viewer",
		category: "Terminal",
		description: "Search text in the rendered file viewer",
	},
	FIND_IN_CHAT: {
		key: {
			mac: L("meta+f"),
			windows: L("ctrl+shift+f"),
			linux: L("ctrl+shift+f"),
		},
		label: "Find in Chat",
		category: "Terminal",
		description: "Search text in the active chat",
	},
	FIND_IN_CHANGES: {
		key: {
			mac: L("meta+f"),
			windows: L("ctrl+shift+f"),
			linux: L("ctrl+shift+f"),
		},
		label: "Find in Changes",
		category: "Terminal",
		description: "Search text in the changes diff",
	},
	NEW_GROUP: {
		key: {
			mac: L("meta+t"),
			windows: L("ctrl+shift+t"),
			linux: L("ctrl+shift+t"),
		},
		label: "New Terminal",
		category: "Terminal",
	},
	NEW_CHAT: {
		key: {
			mac: L("meta+shift+t"),
			windows: L("ctrl+shift+alt+t"),
			linux: L("ctrl+shift+alt+t"),
		},
		label: "New Chat",
		category: "Terminal",
	},
	REOPEN_TAB: {
		key: {
			mac: L("meta+shift+r"),
			windows: L("ctrl+shift+alt+r"),
			linux: L("ctrl+shift+alt+r"),
		},
		label: "Reopen Closed Tab",
		category: "Terminal",
	},
	NEW_BROWSER: {
		key: {
			mac: L("meta+shift+b"),
			windows: L("ctrl+shift+alt+b"),
			linux: L("ctrl+shift+alt+b"),
		},
		label: "New Browser",
		category: "Terminal",
	},
	CLOSE_TERMINAL: {
		key: {
			mac: L("meta+w"),
			windows: L("ctrl+shift+w"),
			linux: L("ctrl+shift+w"),
		},
		label: "Close Terminal",
		category: "Terminal",
	},
	CLOSE_TAB: {
		key: {
			mac: L("meta+shift+w"),
			windows: L("ctrl+shift+alt+w"),
			linux: L("ctrl+shift+alt+w"),
		},
		label: "Close Tab",
		category: "Terminal",
		description: "Close the current tab",
	},
	CLEAR_TERMINAL: {
		key: {
			mac: L("meta+k"),
			windows: L("ctrl+shift+k"),
			linux: L("ctrl+shift+k"),
		},
		label: "Clear Terminal",
		category: "Terminal",
	},
	SCROLL_TO_BOTTOM: {
		key: {
			mac: "meta+shift+down",
			windows: "ctrl+end",
			linux: "ctrl+end",
		},
		label: "Scroll to Bottom",
		category: "Terminal",
		description: "Scroll the active terminal to the bottom",
	},
	CHAT_TO_TOP: {
		key: { mac: "pageup", windows: "pageup", linux: "pageup" },
		label: "Chat: Jump to Top",
		category: "Terminal",
		description: "Jump the session chat to its first message",
	},
	// Ctrl+F off the Mac too: the chat has no terminal to keep it for.
	CHAT_FIND: {
		key: { mac: L("meta+f"), windows: L("ctrl+f"), linux: L("ctrl+f") },
		label: "Chat: Find",
		category: "Terminal",
		description: "Find text in the open session's conversation",
	},
	CHAT_TO_BOTTOM: {
		key: { mac: "pagedown", windows: "pagedown", linux: "pagedown" },
		label: "Chat: Jump to Bottom",
		category: "Terminal",
		description: "Jump the session chat to its latest message",
	},
	PREV_TAB_ALT: {
		key: {
			mac: "ctrl+shift+tab",
			windows: "ctrl+shift+tab",
			linux: "ctrl+shift+tab",
		},
		label: "Previous Tab (Alt)",
		category: "Terminal",
	},
	NEXT_TAB_ALT: {
		key: { mac: "ctrl+tab", windows: "ctrl+tab", linux: "ctrl+tab" },
		label: "Next Tab (Alt)",
		category: "Terminal",
	},
	PREV_TAB: {
		key: {
			mac: "meta+alt+left",
			windows: "ctrl+shift+alt+left",
			linux: "ctrl+shift+alt+left",
		},
		label: "Previous Tab",
		category: "Terminal",
		description: "Focus the previous tab in the active workspace",
	},
	NEXT_TAB: {
		key: {
			mac: "meta+alt+right",
			windows: "ctrl+shift+alt+right",
			linux: "ctrl+shift+alt+right",
		},
		label: "Next Tab",
		category: "Terminal",
		description: "Focus the next tab in the active workspace",
	},
	FOCUS_PANE_LEFT: {
		key: { mac: null, windows: null, linux: null },
		label: "Focus Pane Left",
		category: "Terminal",
		description: "Focus the pane to the left of the active pane",
	},
	FOCUS_PANE_RIGHT: {
		key: { mac: null, windows: null, linux: null },
		label: "Focus Pane Right",
		category: "Terminal",
		description: "Focus the pane to the right of the active pane",
	},
	FOCUS_PANE_UP: {
		key: { mac: null, windows: null, linux: null },
		label: "Focus Pane Up",
		category: "Terminal",
		description: "Focus the pane above the active pane",
	},
	FOCUS_PANE_DOWN: {
		key: { mac: null, windows: null, linux: null },
		label: "Focus Pane Down",
		category: "Terminal",
		description: "Focus the pane below the active pane",
	},
	JUMP_TO_TAB_1: {
		key: {
			mac: L("meta+alt+1"),
			windows: L("ctrl+shift+alt+1"),
			linux: L("ctrl+shift+alt+1"),
		},
		label: "Switch to Tab 1",
		category: "Terminal",
	},
	JUMP_TO_TAB_2: {
		key: {
			mac: L("meta+alt+2"),
			windows: L("ctrl+shift+alt+2"),
			linux: L("ctrl+shift+alt+2"),
		},
		label: "Switch to Tab 2",
		category: "Terminal",
	},
	JUMP_TO_TAB_3: {
		key: {
			mac: L("meta+alt+3"),
			windows: L("ctrl+shift+alt+3"),
			linux: L("ctrl+shift+alt+3"),
		},
		label: "Switch to Tab 3",
		category: "Terminal",
	},
	JUMP_TO_TAB_4: {
		key: {
			mac: L("meta+alt+4"),
			windows: L("ctrl+shift+alt+4"),
			linux: L("ctrl+shift+alt+4"),
		},
		label: "Switch to Tab 4",
		category: "Terminal",
	},
	JUMP_TO_TAB_5: {
		key: {
			mac: L("meta+alt+5"),
			windows: L("ctrl+shift+alt+5"),
			linux: L("ctrl+shift+alt+5"),
		},
		label: "Switch to Tab 5",
		category: "Terminal",
	},
	JUMP_TO_TAB_6: {
		key: {
			mac: L("meta+alt+6"),
			windows: L("ctrl+shift+alt+6"),
			linux: L("ctrl+shift+alt+6"),
		},
		label: "Switch to Tab 6",
		category: "Terminal",
	},
	JUMP_TO_TAB_7: {
		key: {
			mac: L("meta+alt+7"),
			windows: L("ctrl+shift+alt+7"),
			linux: L("ctrl+shift+alt+7"),
		},
		label: "Switch to Tab 7",
		category: "Terminal",
	},
	JUMP_TO_TAB_8: {
		key: {
			mac: L("meta+alt+8"),
			windows: L("ctrl+shift+alt+8"),
			linux: L("ctrl+shift+alt+8"),
		},
		label: "Switch to Tab 8",
		category: "Terminal",
	},
	JUMP_TO_TAB_9: {
		key: {
			mac: L("meta+alt+9"),
			windows: L("ctrl+shift+alt+9"),
			linux: L("ctrl+shift+alt+9"),
		},
		label: "Switch to Tab 9",
		category: "Terminal",
	},
	OPEN_PRESET_1: {
		key: { mac: L("ctrl+1"), windows: L("ctrl+1"), linux: L("ctrl+1") },
		label: "Open Preset 1",
		category: "Terminal",
	},
	OPEN_PRESET_2: {
		key: { mac: L("ctrl+2"), windows: L("ctrl+2"), linux: L("ctrl+2") },
		label: "Open Preset 2",
		category: "Terminal",
	},
	OPEN_PRESET_3: {
		key: { mac: L("ctrl+3"), windows: L("ctrl+3"), linux: L("ctrl+3") },
		label: "Open Preset 3",
		category: "Terminal",
	},
	OPEN_PRESET_4: {
		key: { mac: L("ctrl+4"), windows: L("ctrl+4"), linux: L("ctrl+4") },
		label: "Open Preset 4",
		category: "Terminal",
	},
	OPEN_PRESET_5: {
		key: { mac: L("ctrl+5"), windows: L("ctrl+5"), linux: L("ctrl+5") },
		label: "Open Preset 5",
		category: "Terminal",
	},
	OPEN_PRESET_6: {
		key: { mac: L("ctrl+6"), windows: L("ctrl+6"), linux: L("ctrl+6") },
		label: "Open Preset 6",
		category: "Terminal",
	},
	OPEN_PRESET_7: {
		key: { mac: L("ctrl+7"), windows: L("ctrl+7"), linux: L("ctrl+7") },
		label: "Open Preset 7",
		category: "Terminal",
	},
	OPEN_PRESET_8: {
		key: { mac: L("ctrl+8"), windows: L("ctrl+8"), linux: L("ctrl+8") },
		label: "Open Preset 8",
		category: "Terminal",
	},
	OPEN_PRESET_9: {
		key: { mac: L("ctrl+9"), windows: L("ctrl+9"), linux: L("ctrl+9") },
		label: "Open Preset 9",
		category: "Terminal",
	},

	// Chat
	FOCUS_CHAT_INPUT: {
		key: {
			mac: L("meta+j"),
			windows: L("ctrl+shift+j"),
			linux: L("ctrl+shift+j"),
		},
		label: "Focus Chat Input",
		category: "Terminal",
	},
	CHAT_ADD_ATTACHMENT: {
		key: {
			mac: L("meta+u"),
			windows: L("ctrl+shift+u"),
			linux: L("ctrl+shift+u"),
		},
		label: "Add Attachment",
		category: "Terminal",
	},

	// Window
	OPEN_IN_APP: {
		key: {
			mac: L("meta+o"),
			windows: L("ctrl+shift+o"),
			linux: L("ctrl+shift+o"),
		},
		label: "Open in App",
		category: "Window",
		description: "Open workspace in external app (Cursor, VS Code, etc.)",
	},
	COPY_PATH: {
		key: {
			mac: L("meta+shift+c"),
			windows: L("ctrl+shift+alt+c"),
			linux: L("ctrl+shift+alt+c"),
		},
		label: "Copy Path",
		category: "Window",
		description: "Copy the workspace path to the clipboard",
	},

	// The native menu's own items: the renderer pushes these to main (see
	// routes/-layout.tsx), which registers them as menu accelerators.
	RELOAD_WINDOW: {
		key: { mac: L("meta+r"), windows: L("ctrl+r"), linux: L("ctrl+r") },
		label: "Reload",
		category: "Window",
		description: "Reload the Odin window",
	},
	CLOSE_WINDOW: {
		key: {
			mac: L("meta+shift+q"),
			windows: L("ctrl+shift+q"),
			linux: L("ctrl+shift+q"),
		},
		label: "Close Window",
		category: "Window",
	},
	ZOOM_RESET: {
		key: { mac: L("meta+0"), windows: L("ctrl+0"), linux: L("ctrl+0") },
		label: "Actual Size",
		category: "Window",
	},
	ZOOM_IN: {
		key: {
			mac: L("meta+equal"),
			windows: L("ctrl+equal"),
			linux: L("ctrl+equal"),
		},
		label: "Zoom In",
		category: "Window",
	},
	ZOOM_OUT: {
		key: {
			mac: L("meta+minus"),
			windows: L("ctrl+minus"),
			linux: L("ctrl+minus"),
		},
		label: "Zoom Out",
		category: "Window",
	},

	// Help
	OPEN_SETTINGS: {
		key: {
			mac: L("meta+comma"),
			windows: L("ctrl+comma"),
			linux: L("ctrl+comma"),
		},
		label: "Open Settings",
		category: "Help",
	},
	SHOW_HOTKEYS: {
		key: {
			mac: L("meta+shift+slash"),
			windows: L("ctrl+shift+slash"),
			linux: L("ctrl+shift+slash"),
		},
		label: "Show Keyboard Shortcuts",
		category: "Help",
	},
	OPEN_COMMAND_PALETTE: {
		key: {
			mac: L("meta+shift+k"),
			windows: L("ctrl+shift+k"),
			linux: L("ctrl+shift+k"),
		},
		label: "Open Command Palette",
		category: "Help",
		description: "Open the global command palette",
	},
	CHECK_RESOURCES: {
		key: {
			mac: L("meta+shift+u"),
			windows: L("ctrl+shift+alt+u"),
			linux: L("ctrl+shift+alt+u"),
		},
		label: "Check Resources",
		category: "Help",
		description: "Open the resource usage view in the command palette",
	},
} as const satisfies Record<string, HotkeyRegistryDefinition>;

export type HotkeyId = keyof typeof HOTKEYS_REGISTRY;

/** Hotkey definitions resolved for the current platform (computed once at import time) */
export const HOTKEYS = Object.fromEntries(
	Object.entries(HOTKEYS_REGISTRY).map(([id, def]) => [
		id,
		{ ...def, key: def.key[PLATFORM] },
	]),
) as Record<HotkeyId, HotkeyDefinition>;
