import { useChatPreferencesStore } from "renderer/stores/chat-preferences/store";
import { useClaudeCommand } from "renderer/stores/claude-command";
import { useDoneStore } from "renderer/stores/done";
import { useIdleClose } from "renderer/stores/idle-close";
import { useIdleCompact } from "renderer/stores/idle-compact";
import { useInAppBrowser } from "renderer/stores/in-app-browser";
import { useLaunchLimits } from "renderer/stores/launch-limits";
import { useLimitReset } from "renderer/stores/limit-reset";
import { useMarkdownPreferencesStore } from "renderer/stores/markdown-preferences/store";
import { useNextInLinePrompt } from "renderer/stores/next-in-line-prompt";
import { useOdinRules } from "renderer/stores/odin-rules";
import { useOneByOne } from "renderer/stores/one-by-one";
import { useSeenEmails } from "renderer/stores/seen-emails";
import { useSessionInstructions } from "renderer/stores/session-instructions";
import { useSessionView } from "renderer/stores/session-view";
import { useSettingsStore } from "renderer/stores/settings-state";
import { useSidebarStore } from "renderer/stores/sidebar-state";
import { useSimpleMode } from "renderer/stores/simple-mode";
import { useTabsStore } from "renderer/stores/tabs/store";
import { useThemeStore } from "renderer/stores/theme/store";
import { useTitleOverrides } from "../all/title-overrides";
import { useReminders } from "../components/Reminders";
import { useReplyWatch } from "../components/ReplyWatch";
import { useBacklogReview } from "./useBacklogReview";
import { useOdinTasks } from "./useOdinTasks";

/**
 * The board's own state - settings, backlog, rules, reminders, sessions -
 * which lives in the renderer, so the raven reads and changes it here. Main's
 * operations go through action=api / action=call instead.
 */
type Store = {
	getState: () => object;
	setState: (partial: Record<string, unknown>) => void;
};
const STORES: Record<string, Store> = {
	nightAgent: useNextInLinePrompt,
	oneByOne: useOneByOne,
	tasks: useOdinTasks,
	backlogReview: useBacklogReview,
	reminders: useReminders,
	replyWatch: useReplyWatch,
	rules: useOdinRules,
	sessionInstructions: useSessionInstructions,
	launchLimits: useLaunchLimits,
	claudeCommand: useClaudeCommand,
	done: useDoneStore,
	idleClose: useIdleClose,
	idleCompact: useIdleCompact,
	limitReset: useLimitReset,
	seenEmails: useSeenEmails,
	titleOverrides: useTitleOverrides,
	sessionView: useSessionView,
	simpleMode: useSimpleMode,
	chatPreferences: useChatPreferencesStore,
	markdownPreferences: useMarkdownPreferencesStore,
	inAppBrowser: useInAppBrowser,
	settingsScreen: useSettingsStore,
	sidebar: useSidebarStore,
	theme: useThemeStore,
	sessions: useTabsStore,
} as unknown as Record<string, Store>;

/**
 * Switches that start work with nobody watching. Only action=setting turns
 * one on, after asking in the window; action=set and action=run turning one
 * on are refused (and undone), so that question can't be skipped. Turning
 * one off stays open to both.
 */
export const GUARDED: {
	store: string;
	label: string;
	on: (state: Record<string, unknown>) => boolean;
	off: () => void;
}[] = [
	{
		store: "nightAgent",
		label: "Work the backlog overnight",
		on: (state) =>
			(state.offHours as { enabled?: unknown } | undefined)?.enabled === true,
		off: () => useNextInLinePrompt.getState().setOffHours({ enabled: false }),
	},
];

const guardedReply = (label: string) =>
	`Not changed: "${label}" is turned on with action=setting, which asks the user in Odin first.`;

const MAX_REPLY = 30_000;
const clip = (text: string) =>
	text.length > MAX_REPLY
		? `${text.slice(0, MAX_REPLY)}\n... cut at ${MAX_REPLY} characters - read one field with key=.`
		: text;

/** State without its setter functions. */
const dataOf = (store: Store) =>
	Object.fromEntries(
		Object.entries(store.getState()).filter(
			([, value]) => typeof value !== "function",
		),
	);

const isPlain = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === "object" && !Array.isArray(value);

/** Objects merge key by key, so `{"offHours":{"enabled":true}}` keeps the rest. */
const merge = (base: unknown, patch: unknown): unknown =>
	isPlain(base) && isPlain(patch)
		? Object.fromEntries(
				[...new Set([...Object.keys(base), ...Object.keys(patch)])].map(
					(key) => [
						key,
						key in patch ? merge(base[key], patch[key]) : base[key],
					],
				),
			)
		: patch;

/**
 * Lists keep only the items whose JSON mentions `q`, so one rule or task is
 * one call. Lists nested in objects (a profile's swept rows) are filtered too.
 */
export const matching = (
	data: Record<string, unknown>,
	q: string,
): Record<string, unknown> =>
	Object.fromEntries(
		Object.entries(data).map(([key, value]) => [key, matchValue(value, q)]),
	);

const matchValue = (value: unknown, q: string): unknown =>
	Array.isArray(value)
		? value.filter((item) =>
				JSON.stringify(item).toLowerCase().includes(q.toLowerCase()),
			)
		: isPlain(value)
			? matching(value, q)
			: value;

/** action=state: the store names, or one store's data (or one `key` of it, or only the list items matching `q`). */
export function readState(args: Record<string, string>): string {
	if (!args.store)
		return `Stores: ${Object.keys(STORES).join(", ")}. Read one with store=<name>.`;
	const store = STORES[args.store];
	if (!store) return `No store "${args.store}".`;
	const data = args.q ? matching(dataOf(store), args.q) : dataOf(store);
	const json =
		JSON.stringify(args.key ? data[args.key] : data, null, 1) ?? "undefined";
	return clip(
		args.key
			? json
			: `${json}\nFunctions (call with action=run): ${functionsOf(store).join(", ")}`,
	);
}

const functionsOf = (store: Store) =>
	Object.entries(store.getState())
		.filter(([, value]) => typeof value === "function")
		.map(([name]) => name);

/**
 * action=run: call one of a store's functions - `setTheme`, `addTask`, the
 * same ones its screen's controls call, side effects and all. `set` only
 * merges data, so a change that has to apply something (the theme's colors)
 * needs this. `args` is a JSON array of the arguments.
 */
export async function runAction(args: Record<string, string>): Promise<string> {
	const store = STORES[args.store ?? ""];
	if (!store) return `No store "${args.store}" - list them with action=state.`;
	const fn = (store.getState() as Record<string, unknown>)[args.fn ?? ""];
	if (typeof fn !== "function")
		return `${args.store} has no function "${args.fn}". It has: ${functionsOf(store).join(", ")}.`;
	let params: unknown;
	try {
		params = JSON.parse(args.args ?? "[]");
	} catch {
		return "args must be a JSON array.";
	}
	if (!Array.isArray(params)) return "args must be a JSON array.";
	const guards = GUARDED.filter((guard) => guard.store === args.store);
	const wasOn = guards.map((guard) => guard.on(dataOf(store)));
	try {
		const result = await fn(...params);
		const turnedOn = guards.find(
			(guard, index) => !wasOn[index] && guard.on(dataOf(store)),
		);
		if (turnedOn) {
			turnedOn.off();
			return guardedReply(turnedOn.label);
		}
		return result === undefined
			? `Ran ${args.store}.${args.fn}.`
			: clip(JSON.stringify(result, null, 1));
	} catch (error) {
		return `Failed: ${error instanceof Error ? error.message : String(error)}`;
	}
}

/** action=set: merge `patch` (JSON) into a store - what its screen's controls do. */
export function writeState(args: Record<string, string>): string {
	const store = STORES[args.store ?? ""];
	if (!store) return `No store "${args.store}" - list them with action=state.`;
	let patch: unknown;
	try {
		patch = JSON.parse(args.patch ?? "");
	} catch {
		return "patch must be JSON.";
	}
	if (!isPlain(patch)) return "patch must be a JSON object.";
	const data = dataOf(store);
	const unknownKeys = Object.keys(patch).filter((key) => !(key in data));
	if (unknownKeys.length)
		return `${args.store} has no ${unknownKeys.join(", ")} - read it with action=state.`;
	const next = merge(data, patch) as Record<string, unknown>;
	const turnedOn = GUARDED.find(
		(guard) => guard.store === args.store && !guard.on(data) && guard.on(next),
	);
	if (turnedOn) return guardedReply(turnedOn.label);
	store.setState(next);
	return `Updated ${args.store}: ${Object.keys(patch).join(", ")}.`;
}
