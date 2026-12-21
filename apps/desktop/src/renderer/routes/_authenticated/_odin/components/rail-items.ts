/**
 * The rail, in order. Every feed - my own tasks, Slack, Jira, PRs, Notion,
 * is one Tasks entry: they're all things to do, so they live behind a single icon
 * and switch through the strip in the view's header (FeedTabs). The per-feed
 * keys still jump straight to one; each is rebindable in Settings → Keyboard.
 */
export const RAIL_ITEMS = [
	{
		to: "/board" as const,
		hotkey: "ODIN_BOARD" as const,
		label: "Dev Board",
		Icon: LuColumns3,
	},
	{
		to: "/all" as const,
		hotkey: "ODIN_ALL" as const,
		label: "Tasks",
		Icon: LuClipboardCheck,
	},
	// Its own entry, not a feed tab: it cuts every feed's tasks by project.
	{
		to: "/projects" as const,
		label: "Library",
		Icon: LuLibrary,
	},
	// Its own entry, not a feed tab: an automation isn't waiting on you, it runs itself.
	{
		to: "/automations" as const,
		hotkey: "ODIN_AUTOMATIONS" as const,
		label: "Automations",
		Icon: LuZap,
	},
	{
		to: "/night-agent" as const,
		label: "Night Agent",
		Icon: LuMoon,
	},
	// Its own page rather than a feed tab: the strip answers "what's waiting
	// on me" from a source; this answers "what can go".
	{
		to: "/review" as const,
		hotkey: "ODIN_REVIEW" as const,
		label: "Review",
		Icon: LuScale,
	},
	// Teammates' agents asking yours, and every conversation between them.
	{
		to: "/agent-talk" as const,
		label: "Agent to agent",
		Icon: LuBot,
	},
	{
		to: "/insights" as const,
		hotkey: "ODIN_INSIGHTS" as const,
		label: "Insights",
		Icon: LuChartColumn,
	},
];

/**
 * Settings is app chrome, not a feed - foot of the rail. The stock entry point
 * lives in the sidebar this fork redirects away from, so without this the
 * settings screen (rail key rebinding included) is unreachable by mouse.
 */
export const SETTINGS_ITEM = {
	to: "/settings" as const,
	hotkey: "OPEN_SETTINGS" as const,
	label: "Settings",
	Icon: LuSettings,
};

import {
	LuBot,
	LuChartColumn,
	LuClipboardCheck,
	LuColumns3,
	LuLibrary,
	LuMoon,
	LuScale,
	LuSettings,
	LuZap,
} from "react-icons/lu";
