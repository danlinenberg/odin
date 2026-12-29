// biome-ignore lint/style/noRestrictedImports: the Bootstrap cloud is Odin's remote-session icon
import { BsCloud } from "react-icons/bs";
import {
	LuBell,
	LuHardDrive,
	LuKeyboard,
	LuListOrdered,
	LuPalette,
	LuPlug,
	LuSlidersHorizontal,
	LuSquareTerminal,
	LuUserPen,
} from "react-icons/lu";
import type { FeatureFlag, FeatureFlags } from "shared/feature-flags";

/**
 * Odin's settings screens, each with the things on it spelled out underneath,
 * so you can tell where a setting lives without opening every screen. One
 * topic per screen: who you are (Connections), a session's life here
 * (Sessions), how you sound (Personalization), away from here (Remote), the
 * disk (Storage), and so on. The
 * inherited workspace sections keep their routes but have no entry here.
 */
export const SCREENS = [
	{
		to: "/settings/connections",
		label: "Connections",
		hint: "Profiles, Claude, Slack, GitHub, Jira, Notion, Gmail, ClickUp, Calendar, Airtable, Determ",
		icon: LuPlug,
	},
	{
		to: "/settings/sessions",
		label: "Running tasks",
		hint: "Default folder, limits, idle close",
		icon: LuSquareTerminal,
	},
	{
		to: "/settings/personalization",
		label: "Personalization",
		hint: "Your voice in drafts, Slack sending",
		icon: LuUserPen,
	},
	{
		to: "/settings/remote",
		label: "Remote",
		hint: "EC2 or SSH host, auto-start, phone app, Remote Control",
		icon: BsCloud,
	},
	{
		to: "/settings/storage",
		label: "Storage",
		hint: "Worktrees, cleanup, iCloud backup",
		icon: LuHardDrive,
	},
	{
		to: "/settings/backlog",
		label: "Backlog & Night Agent",
		hint: "Next in line, Night Agent, Review",
		icon: LuListOrdered,
	},
	{
		to: "/settings/ringtones",
		label: "Notifications",
		hint: "Banners, sound, reminder time",
		icon: LuBell,
	},
	{
		to: "/settings/appearance",
		label: "Appearance",
		hint: "Theme, text size, chat view, links",
		icon: LuPalette,
	},
	{
		to: "/settings/keyboard",
		label: "Keyboard",
		hint: "Shortcuts for every screen",
		icon: LuKeyboard,
	},
	{
		to: "/settings/advanced",
		label: "Advanced",
		hint: "Claude command, default prompt, updates",
		icon: LuSlidersHorizontal,
	},
] as const satisfies readonly {
	to: string;
	label: string;
	hint: string;
	icon: unknown;
	/** Shown only in builds where this feature flag is on. */
	flag?: FeatureFlag;
}[];

type ScreenRoute = (typeof SCREENS)[number]["to"];

export interface SettingEntry {
	/** Exactly the row's label on screen - it's how the row is found to scroll to. */
	label: string;
	/** A Settings screen, or the Agent to agent page, which has its own settings. */
	to: ScreenRoute | "/agent-talk";
	section: string;
	/** Words people search for that the label doesn't say. */
	keywords?: string;
}

/**
 * Every setting the search box can find. A label here must match the
 * `data-setting` its row renders (SettingRow / SettingsSection do it from
 * their label / title); settings-index.test.ts fails when one drifts.
 */
export const SETTINGS_INDEX: SettingEntry[] = [
	{
		label: "Profiles",
		to: "/settings/connections",
		section: "Profiles",
		keywords: "profile switch add delete rename work private",
	},
	{
		label: "Claude",
		to: "/settings/connections",
		section: "Accounts",
		keywords: "account sign in login plan claude.ai code reconnect",
	},
	{
		label: "Slack",
		to: "/settings/connections",
		section: "Accounts",
		keywords: "account sign in connect reactions emoji queue eyes",
	},
	{
		label: "GitHub",
		to: "/settings/connections",
		section: "Accounts",
		keywords: "account sign in connect pull requests pr reviews",
	},
	{
		label: "Jira",
		to: "/settings/connections",
		section: "Accounts",
		keywords: "account sign in connect issues tickets",
	},
	{
		label: "Notion",
		to: "/settings/connections",
		section: "Accounts",
		keywords: "account sign in connect database pages teamspace",
	},
	{
		label: "Gmail",
		to: "/settings/connections",
		section: "Accounts",
		keywords: "account sign in connect email mail unread",
	},
	{
		label: "ClickUp",
		to: "/settings/connections",
		section: "Accounts",
		keywords: "account sign in connect tasks token",
	},
	{
		label: "Airtable",
		to: "/settings/connections",
		section: "Accounts",
		keywords: "account connect tasks token records views base",
	},
	{
		label: "Determ",
		to: "/settings/connections",
		section: "Accounts",
		keywords: "account connect mentions media monitoring token feed",
	},
	{
		label: "Calendar",
		to: "/settings/connections",
		section: "Accounts",
		keywords:
			"account connect calendar meetings google outlook ical ics secret address",
	},
	{
		label: "Default folder",
		to: "/settings/sessions",
		section: "Where they start",
		keywords: "repo repository folder checkout path directory workspace git",
	},
	{
		label: "Full Disk Access",
		to: "/settings/sessions",
		section: "Where they start",
		keywords: "permission privacy prompt music photos macos tcc allow",
	},
	{
		label: "Claude command",
		to: "/settings/advanced",
		section: "What they run",
		keywords: "launch command alias binary claude code cli wrapper",
	},
	{
		label: "Update plugins",
		to: "/settings/advanced",
		section: "Plugins",
		keywords: "skills plugins marketplace update upgrade latest version sync",
	},
	{
		label: "Open-source tools",
		to: "/settings/advanced",
		section: "Open-source tools",
		keywords:
			"install library cli agent reach agent-reach internet web search read youtube subtitles github reddit twitter x bilibili",
	},
	{
		label: "Update Odin when idle",
		to: "/settings/advanced",
		section: "Updates",
		keywords: "auto automatic background upgrade new version release restart",
	},
	{
		label: "Agent conversations",
		to: "/agent-talk",
		section: "Settings",
		keywords: "agent to agent teammates sessions talk conversations a2a",
	},
	{
		label: "Match me on topics",
		to: "/agent-talk",
		section: "Settings",
		keywords: "agent to agent topics follow custom matching rules teammates",
	},
	{
		label: "Topics you follow",
		to: "/agent-talk",
		section: "Settings",
		keywords: "agent to agent topics custom matching rules teammates area",
	},
	{
		label: "Ignored matches",
		to: "/agent-talk",
		section: "Settings",
		keywords: "agent to agent ignore things like this mute teammate matches",
	},
	{
		label: "Your team link",
		to: "/agent-talk",
		section: "Settings",
		keywords: "team link add teammate invite connect agent to agent relay",
	},
	{
		label: "Default prompt",
		to: "/settings/advanced",
		section: "What they run",
		keywords: "instructions system prompt action items task end",
	},
	{
		label: "Hold new sessions when this computer is",
		to: "/settings/sessions",
		section: "When they start",
		keywords: "cpu load busy launch limit queue",
	},
	{
		label: "Hold new sessions when free memory is under",
		to: "/settings/sessions",
		section: "When they start",
		keywords: "memory ram gb launch limit queue",
	},
	{
		label: "Hold new sessions when free disk is under",
		to: "/settings/sessions",
		section: "When they start",
		keywords: "disk space full free gb launch limit queue",
	},
	{
		label: "Hold new sessions when this many are working",
		to: "/settings/sessions",
		section: "When they start",
		keywords: "max concurrent agents parallel launch limit queue",
	},
	{
		label: "One session per repo at a time",
		to: "/settings/sessions",
		section: "When they start",
		keywords: "checkout parallel worktree queue",
	},
	{
		label: "Write drafts in my voice",
		to: "/settings/personalization",
		section: "Your voice",
		keywords:
			"voice tone style draft slack reply jira comment train learn writing corrections",
	},
	{
		label: "Train now",
		to: "/settings/personalization",
		section: "Your voice",
		keywords: "voice train learn style guide slack messages",
	},
	{
		label: "Let sessions send Slack messages",
		to: "/settings/personalization",
		section: "Slack",
		keywords:
			"slack send post message draft schedule allow block permission deny",
	},
	{
		label: "Auto-eyes @-mentions in Slack",
		to: "/settings/personalization",
		section: "Slack",
		keywords:
			"slack eyes mention react reaction auto queue tag seen acknowledge",
	},
	{
		label: "Auto-start new tasks",
		to: "/settings/remote",
		section: "Auto-start new tasks",
		keywords:
			"auto start automatic launch new task slack eyes jira github notion remote host",
	},
	{
		label: "Rename sessions automatically",
		to: "/settings/sessions",
		section: "On the board",
		keywords: "auto rename card title name",
	},
	{
		label: "Show Today every morning",
		to: "/settings/sessions",
		section: "On the board",
		keywords:
			"today daily overview morning summary plain workload deadlines due priority",
	},
	{
		label: "Compact conversations moved to Idle",
		to: "/settings/sessions",
		section: "On the board",
		keywords: "compact context summary cache idle park parked waiting",
	},
	{
		label: "Close idle sessions after",
		to: "/settings/sessions",
		section: "On the board",
		keywords: "idle timeout hours close card",
	},
	{
		label: "Use free limit resets",
		to: "/settings/sessions",
		section: "On the board",
		keywords: "usage limit plan reset free weekly 5-hour claude",
	},
	{
		label: "Autopilot for every session",
		to: "/settings/sessions",
		section: "Autopilot",
		keywords:
			"autopilot auto pilot gsd get shit done mode global all sessions default always on",
	},
	{
		label: "Merge pull requests",
		to: "/settings/sessions",
		section: "Autopilot",
		keywords:
			"autopilot auto pilot gsd get shit done mode limits allow merge pr push main auto",
	},
	{
		label: "Delete and overwrite",
		to: "/settings/sessions",
		section: "Autopilot",
		keywords:
			"autopilot auto pilot gsd get shit done mode limits allow destructive delete rm reset force drop",
	},
	{
		label: "Touch credentials and permissions",
		to: "/settings/sessions",
		section: "Autopilot",
		keywords:
			"autopilot auto pilot gsd get shit done mode limits allow security sensitive secrets sudo credentials permissions",
	},
	{
		label: "Restart Odin completely",
		to: "/settings/sessions",
		section: "When they won't start",
		keywords:
			"restart completely daemon terminal pty process exited immediately session spawn failed stuck windows linux",
	},
	{
		label: "Remote host",
		to: "/settings/remote",
		section: "Remote host",
		keywords:
			"ec2 aws instance ssm server host tmux lid shut connectors on the host github accounts on the host claude setup api key plan limit new host launch template what the host gets choose connection check advanced aws profile region packages policy",
	},
	{
		label: "Phone access",
		to: "/settings/remote",
		section: "Phone",
		keywords: "iphone ios android apk app pair qr code mobile relay",
	},
	{
		label: "Remote Control",
		to: "/settings/remote",
		section: "Claude app",
		keywords: "claude.ai code claude app phone follow selected sessions",
	},
	{
		label: "Worktrees",
		to: "/settings/storage",
		section: "Worktrees",
		keywords: "disk space storage free gb delete clean prune worktree size",
	},
	{
		label: "Delete worktrees when their PR merges",
		to: "/settings/storage",
		section: "Cleanup",
		keywords: "prune worktree merged pr disk space automatic clean",
	},
	{
		label: "iCloud Drive",
		to: "/settings/storage",
		section: "Backup",
		keywords: "backup restore copy daily",
	},
	{
		label: "How to sort it",
		to: "/settings/backlog",
		section: "Next in line",
		keywords: "order priority prompt rank ai",
	},
	{
		label: "Pin overdue tasks for",
		to: "/settings/backlog",
		section: "Next in line",
		keywords: "due date overdue days",
	},
	{
		label: "Work the backlog overnight",
		to: "/settings/backlog",
		section: "Night Agent",
		keywords: "night agent overnight enable turn on",
	},
	{
		label: "Hours",
		to: "/settings/backlog",
		section: "Night Agent",
		keywords: "night agent window from to time schedule",
	},
	{
		label: "Time zone",
		to: "/settings/backlog",
		section: "Night Agent",
		keywords: "night agent timezone travel abroad clock hours",
	},
	{
		label: "At most",
		to: "/settings/backlog",
		section: "Night Agent",
		keywords: "night agent max sessions per night limit",
	},
	{
		label: "Instructions",
		to: "/settings/backlog",
		section: "Night Agent",
		keywords: "night agent prompt exclude",
	},
	{
		label: "Sweep the backlog every",
		to: "/settings/backlog",
		section: "Review",
		keywords: "review sweep interval hours drop",
	},
	{
		label: "Desktop banners",
		to: "/settings/ringtones",
		section: "When a session finishes",
		keywords: "banner alert macos system settings popup",
	},
	{
		label: "Sound",
		to: "/settings/ringtones",
		section: "When a session finishes",
		keywords: "sound mute ringtone audio chime",
	},
	{
		label: "Volume",
		to: "/settings/ringtones",
		section: "When a session finishes",
		keywords: "sound loud quiet",
	},
	{
		label: "Notify at",
		to: "/settings/ringtones",
		section: "Reminders",
		keywords: "reminder remind me due date time morning",
	},
	{
		label: "Simple mode",
		to: "/settings/appearance",
		section: "Layout",
		keywords: "easy basic plain minimal fewer screens beginner layout",
	},
	{
		label: "Theme",
		to: "/settings/appearance",
		section: "Theme",
		keywords: "light dark bright mode color colour system appearance",
	},
	{
		label: "Custom themes",
		to: "/settings/appearance",
		section: "Theme",
		keywords: "import theme file json starter export",
	},
	{
		label: "Text size",
		to: "/settings/appearance",
		section: "Text",
		keywords: "font size bigger smaller larger zoom scale readable",
	},
	{
		label: "Show sessions as a chat",
		to: "/settings/appearance",
		section: "Sessions",
		keywords: "chat terminal claude desktop ui display view messages",
	},
	{
		label: "Fold long replies",
		to: "/settings/appearance",
		section: "Sessions",
		keywords: "fold collapse shorten long reply tldr tl;dr chat",
	},
	{
		label: "Open links inside Odin",
		to: "/settings/appearance",
		section: "Links",
		keywords: "in-app browser default external chrome safari always per site",
	},
	{
		label: "Shortcuts",
		to: "/settings/keyboard",
		section: "Shortcuts",
		keywords: "keyboard hotkey keys rebind",
	},
	{
		label: "Double-tap to show or hide Odin",
		to: "/settings/keyboard",
		section: "From any app",
		keywords:
			"double tap global hotkey open hide odin anywhere key mapping button synergy",
	},
];

const SCREEN_LABEL = new Map<string, string>(
	SCREENS.map((screen) => [screen.to, screen.label]),
).set("/agent-talk", "Agent to agent");

export function screenLabel(to: SettingEntry["to"]): string {
	return SCREEN_LABEL.get(to) ?? "";
}

/**
 * Settings matching every word of `query`, against label, section, screen and
 * keywords. Label hits rank first; ties keep sidebar order.
 */
/** The screens this build shows: those without a flag, or whose flag is on. */
export function visibleScreens(flags: FeatureFlags | undefined) {
	return SCREENS.filter(
		(screen: { to: string; flag?: FeatureFlag }) =>
			!screen.flag || flags?.[screen.flag] === true,
	);
}

export function searchSettings(
	query: string,
	flags?: FeatureFlags,
): SettingEntry[] {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	if (words.length === 0) return [];
	const shown = new Set<string>(visibleScreens(flags).map((s) => s.to)).add(
		"/agent-talk",
	);
	return SETTINGS_INDEX.flatMap((entry) => {
		if (!shown.has(entry.to)) return [];
		const label = entry.label.toLowerCase();
		const haystack =
			`${label} ${entry.section} ${screenLabel(entry.to)} ${entry.keywords ?? ""}`.toLowerCase();
		if (!words.every((word) => haystack.includes(word))) return [];
		return [{ entry, score: words.filter((w) => label.includes(w)).length }];
	})
		.sort((a, b) => b.score - a.score)
		.map(({ entry }) => entry);
}
