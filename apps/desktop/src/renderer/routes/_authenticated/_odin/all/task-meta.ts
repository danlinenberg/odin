import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * Where a task stands in Odin, beside the two it always had: no status is
 * "Waiting on you", and Done is the Done store. Odin-only - nothing is
 * written upstream, so a Jira row can be In review here and To Do in Jira.
 */
export const TASK_STATUSES = [
	{ id: "backlog", label: "Backlog" },
	{ id: "prioritised", label: "Prioritised" },
	{ id: "in-progress", label: "In progress" },
	{ id: "in-review", label: "In review" },
	{ id: "on-hold", label: "On hold" },
] as const;
/** A built-in status id, or one you added (`custom:...`). */
export type TaskStatus = string;

/** What kind of work a task is - set by hand, except a PR reads as a review. */
export const TASK_TYPES = [
	{ id: "meeting", label: "Prepare for meeting" },
	{ id: "code", label: "Write code" },
	{ id: "review", label: "Review code" },
	{ id: "read", label: "Read" },
] as const;
/** A built-in type id, or one you added (`custom:...`). */
export type TaskType = string;

/**
 * The piece of work a task belongs to, when it takes several: a name you
 * add, nothing built in. Odin-only, like status and type.
 */
export type TaskProject = string;

/** One choice in the Status, Type or Project dropdown. */
export interface MetaOption {
	id: string;
	label: string;
}

/** Which dropdown a value you added belongs to. */
export type MetaKind = "status" | "type" | "project";

/** Values you can add to one dropdown. Small, so the store stays a singleton. */
export const MAX_CUSTOM_OPTIONS = 40;
const MAX_LABEL = 40;

/**
 * The dropdown's choices: the built-in ones first, in their order, then yours
 * in the order you added them. A value of yours that repeats a built-in or an
 * earlier one (same id, or same label in any case) is left out.
 */
export function mergeOptions(
	builtIn: readonly MetaOption[],
	custom: readonly MetaOption[],
): MetaOption[] {
	const ids = new Set<string>();
	const labels = new Set<string>();
	const out: MetaOption[] = [];
	for (const option of [...builtIn, ...custom]) {
		const label = option.label.trim();
		const key = label.toLowerCase();
		if (!label || ids.has(option.id) || labels.has(key)) continue;
		ids.add(option.id);
		labels.add(key);
		out.push({ id: option.id, label });
	}
	return out;
}

/** True for a value you added, which is the only kind you can remove. */
export const isCustomOption = (id: string) => id.startsWith("custom:");

/**
 * The list with a value named `label` added, or null when the name is empty,
 * already in the dropdown, or the list is full. The id is made from the name,
 * so adding a removed value back again picks up the same id.
 */
export function addOption(
	builtIn: readonly MetaOption[],
	custom: readonly MetaOption[],
	label: string,
): { list: MetaOption[]; id: string } | null {
	const name = label.trim().replace(/\s+/g, " ").slice(0, MAX_LABEL);
	if (!name || custom.length >= MAX_CUSTOM_OPTIONS) return null;
	const taken = mergeOptions(builtIn, custom);
	if (taken.some((o) => o.label.toLowerCase() === name.toLowerCase()))
		return null;
	let id = `custom:${name.toLowerCase()}`;
	for (let n = 2; taken.some((o) => o.id === id); n++)
		id = `custom:${name.toLowerCase()}#${n}`;
	return { list: [...custom, { id, label: name }], id };
}

/**
 * The list with the value `id` named `label` instead, or null when the name is
 * empty or another value already has it. The id stays, so its rows keep it.
 */
export function renameOption(
	builtIn: readonly MetaOption[],
	custom: readonly MetaOption[],
	id: string,
	label: string,
): MetaOption[] | null {
	const name = label.trim().replace(/\s+/g, " ").slice(0, MAX_LABEL);
	const taken = mergeOptions(builtIn, custom).some(
		(o) => o.id !== id && o.label.toLowerCase() === name.toLowerCase(),
	);
	if (!name || taken || !custom.some((o) => o.id === id)) return null;
	return custom.map((o) => (o.id === id ? { id, label: name } : o));
}

/** A deleted project as it was: its place in the list and the rows filed under it. */
export type DeletedProject = MetaOption & {
	index: number;
	keys: string[];
	deletedAt: number;
};

/** Each dropdown's built-in values, and where the store keeps yours and the rows'. */
export const META_KINDS = {
	status: { builtIn: TASK_STATUSES, list: "customStatuses", map: "statuses" },
	type: { builtIn: TASK_TYPES, list: "customTypes", map: "types" },
	project: { builtIn: [], list: "customProjects", map: "projects" },
} as const satisfies Record<
	MetaKind,
	{ builtIn: readonly MetaOption[]; list: string; map: string }
>;

/** The Status dropdown's choices, built-in and yours. */
export function statusOptions(
	custom = useTaskMeta.getState().customStatuses,
): MetaOption[] {
	return mergeOptions(TASK_STATUSES, custom);
}

/** The Type dropdown's choices, built-in and yours. */
export function typeOptions(
	custom = useTaskMeta.getState().customTypes,
): MetaOption[] {
	return mergeOptions(TASK_TYPES, custom);
}

/**
 * The id of the project named `name`, added to the list when it's new. null
 * when the name is empty, or it's new and the list is full.
 */
export function projectNamed(name: string): string | null {
	return (
		existingProject(name) ??
		useTaskMeta.getState().addCustomOption("project", name)
	);
}

/** The id of the project already named `name`, if there is one. */
export function existingProject(name: string | undefined): string | undefined {
	const label = name?.trim().replace(/\s+/g, " ").toLowerCase();
	return useTaskMeta
		.getState()
		.customProjects.find((p) => p.label.toLowerCase() === label)?.id;
}

export const statusLabel = (id: string | undefined) =>
	statusOptions().find((s) => s.id === id)?.label ?? null;
export const typeLabel = (id: string | undefined) =>
	typeOptions().find((t) => t.id === id)?.label ?? null;

/** The type in force: what you picked, else what the source implies (a PR is a review, a meeting is one to prepare for). */
export function typeOf(
	item: { key: string; source: string },
	types: Record<string, TaskType>,
): TaskType | undefined {
	return (
		types[item.key] ??
		(item.source === "GitHub"
			? "review"
			: item.source === "Calendar"
				? "meeting"
				: undefined)
	);
}

const KEEP = 500;

/** The map with `key` set (or cleared) last, trimmed to the newest KEEP. */
function put<T>(map: Record<string, T>, key: string, value: T | null) {
	const { [key]: _, ...rest } = map;
	const entries = Object.entries(rest);
	if (value) entries.push([key, value]);
	return Object.fromEntries(entries.slice(-KEEP));
}

/** Move one entry of a list from `from` to `to` - the queue's drag. */
export function moveKey(list: string[], from: string, to: string): string[] {
	const i = list.indexOf(from);
	const j = list.indexOf(to);
	if (i < 0 || j < 0 || i === j) return list;
	const next = [...list];
	next.splice(j, 0, ...next.splice(i, 1));
	return next;
}

/** Where a row goes on Up next: the top, the end, or a place counted from 1. */
export type QueuePlace = "top" | "end" | number;

/**
 * An API caller's Up next pick ("top", "end" or a place from 1). undefined
 * when none was given, null when it isn't one of those.
 */
export function parseQueuePlace(raw?: string): QueuePlace | null | undefined {
	const value = raw?.trim().toLowerCase();
	if (!value) return undefined;
	if (value === "top" || value === "end") return value;
	const n = Number(value);
	return Number.isInteger(n) && n >= 1 ? n : null;
}

/**
 * An API caller's due date, `YYYY-MM-DD` as the due picker stores it.
 * undefined when none was given, null when it isn't a real calendar day.
 */
export function parseDueDay(raw?: string): string | null | undefined {
	const value = raw?.trim();
	if (!value) return undefined;
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	if (!match) return null;
	const [year, month, day] = match.slice(1).map(Number);
	const date = new Date(Date.UTC(year, month - 1, day));
	return date.getUTCMonth() === month - 1 && date.getUTCDate() === day
		? value
		: null;
}

/**
 * The queue with `key` at `place`, moved there if it was already lined up. A
 * place past the end is the end. Over KEEP, the far end from the new row
 * falls off.
 */
export function placeKey(
	list: string[],
	key: string,
	place: QueuePlace,
): string[] {
	const rest = list.filter((k) => k !== key);
	const at =
		place === "top"
			? 0
			: place === "end"
				? rest.length
				: Math.min(place - 1, rest.length);
	const next = [...rest.slice(0, at), key, ...rest.slice(at)];
	if (next.length <= KEEP) return next;
	return at >= KEEP ? next.slice(-KEEP) : next.slice(0, KEEP);
}

/**
 * A row parked while someone else moves: who or what it waits on, and the
 * day you expect them to - not its due date, the day to look again. On that
 * day it goes back on Up next by itself.
 */
export interface Waiting {
	/** Who or what - a teammate, a PR, "the release". May be empty. */
	on: string;
	/** Local `YYYY-MM-DD` it comes back on Up next. */
	until: string;
	/** When it was parked, epoch ms. */
	setAt: number;
	/** Kept so the "back on Up next" note can name the row. */
	title?: string;
}

/** Days a row waits when you don't pick a day. */
export const WAIT_DAYS = 3;

/** Local `YYYY-MM-DD`, `days` after `now`. */
export function dayAfter(now: number, days: number): string {
	const d = new Date(now);
	d.setDate(d.getDate() + days);
	return [
		d.getFullYear(),
		String(d.getMonth() + 1).padStart(2, "0"),
		String(d.getDate()).padStart(2, "0"),
	].join("-");
}

/** The waiting rows whose day has come, oldest day first. */
export function wokenKeys(
	waiting: Record<string, Waiting>,
	today: string,
): string[] {
	return Object.entries(waiting)
		.filter(([, w]) => w.until <= today)
		.sort((a, b) => a[1].until.localeCompare(b[1].until))
		.map(([key]) => key);
}

/** The map without `key`. */
function drop<T>(map: Record<string, T>, key: string): Record<string, T> {
	if (!(key in map)) return map;
	const { [key]: _, ...rest } = map;
	return rest;
}

/**
 * Per-row status, type and notes, and Up next - the rows you've lined up, in
 * the order you'll take them. Keyed by the All-feed key, like Done.
 * Bounded by KEEP: setting a row moves it to the end, and the oldest fall
 * off. Notes are for rows from Slack, Jira and the rest; your own tasks keep
 * theirs on the task. The values you add to Status and Type are capped at
 * MAX_CUSTOM_OPTIONS each, and removing one clears it off its rows.
 */
export type ProjectFold = "suggested" | "done";

export const useTaskMeta = create<{
	statuses: Record<string, TaskStatus>;
	types: Record<string, TaskType>;
	/** Each row's project. Capped at KEEP rows like the other maps: past that, the oldest picks fall off. */
	projects: Record<string, TaskProject>;
	notes: Record<string, string>;
	queue: string[];
	/** Rows waiting on someone else, off Up next until their day. */
	waiting: Record<string, Waiting>;
	/** Rows hidden from Today's Not started yet list. Capped at KEEP. */
	hiddenToday: string[];
	hideToday: (key: string) => void;
	/** Bring every hidden row back on Today. */
	unhideToday: () => void;
	/** Suggestions you hid on a project's page, as "<project id> <row key>". Capped at KEEP. */
	hiddenSuggested: string[];
	/** Hide a suggestion on its project's page, or bring it back. */
	hideSuggested: (entry: string, hidden?: boolean) => void;
	/** Library and Resources rows you hid, by their Library key. Capped at KEEP. */
	hiddenLibrary: string[];
	/** Hide a Library or Resources row, or bring it back. */
	hideLibrary: (key: string, hidden?: boolean) => void;
	/** Rows Library hid as junk that you unhid, so they stay listed. Capped at KEEP. */
	keptLibrary: string[];
	keepLibrary: (key: string) => void;
	/** Library and Resources rows you starred, listed first. Capped at KEEP. */
	starredLibrary: string[];
	/** Star a Library or Resources row, or take its star off. */
	starLibrary: (key: string, starred?: boolean) => void;
	/** Sections folded away on every project's page; stays until unfolded. */
	projectFolds: ProjectFold[];
	toggleProjectFold: (fold: ProjectFold) => void;
	/** Each project's "Assign here": the tasks you want filed under it, in your words. */
	projectRules: Record<string, string>;
	/** Set a project's rule; empty turns it off. */
	setProjectRule: (id: string, rule: string) => void;
	/** Rows a project's rule already judged, as "<project id> <row key>", so a row you take out stays out. Capped at KEEP. */
	ruleJudged: string[];
	markRuleJudged: (entries: readonly string[]) => void;
	setStatus: (key: string, status: TaskStatus | null) => void;
	setType: (key: string, type: TaskType | null) => void;
	setProject: (key: string, project: TaskProject | null) => void;
	/** Your notes on a row, kept in Odin only; empty clears them. */
	setNote: (key: string, note: string) => void;
	enqueue: (key: string) => void;
	/** Line `key` up at `place`, for the API's add (action=add up_next=...). */
	enqueueAt: (key: string, place: QueuePlace) => void;
	dequeue: (key: string) => void;
	move: (from: string, to: string) => void;
	/** Park `key` until `until`: off Up next, into Waiting on others. */
	wait: (key: string, on: string, until: string, title?: string) => void;
	/** Stop waiting. `back` puts it on top of Up next. */
	unwait: (key: string, back?: boolean) => void;
	/** Every row whose day is `today` or past goes back on top of Up next. Returns their keys. */
	wake: (today: string) => string[];
	/** Statuses you added to the dropdown, after the built-in ones. */
	customStatuses: MetaOption[];
	/** Types you added to the dropdown, after the built-in ones. */
	customTypes: MetaOption[];
	/** Your projects, in the order you added them. */
	customProjects: MetaOption[];
	/** Projects you deleted, with the rows they had: Restore brings one back for 30 days. */
	deletedProjects: DeletedProject[];
	/** Add a value to the Status, Type or Project dropdown. Returns its id, or null when it isn't added. */
	addCustomOption: (kind: MetaKind, label: string) => string | null;
	/** Give a value you added another name. False when the name is empty or taken. */
	renameCustomOption: (kind: MetaKind, id: string, label: string) => boolean;
	/** Take a value you added off its dropdown; rows set to it go back to none. */
	removeCustomOption: (kind: MetaKind, id: string) => void;
}>()(
	persist(
		(set) => ({
			statuses: {},
			types: {},
			projects: {},
			notes: {},
			queue: [],
			waiting: {},
			hiddenToday: [],
			hideToday: (key) =>
				set((s) =>
					s.hiddenToday.includes(key)
						? s
						: { hiddenToday: [...s.hiddenToday, key].slice(-KEEP) },
				),
			unhideToday: () => set({ hiddenToday: [] }),
			hiddenSuggested: [],
			hideSuggested: (entry, hidden = true) =>
				set((s) => {
					const rest = s.hiddenSuggested.filter((e) => e !== entry);
					return {
						hiddenSuggested: hidden ? [...rest, entry].slice(-KEEP) : rest,
					};
				}),
			hiddenLibrary: [],
			hideLibrary: (key, hidden = true) =>
				set((s) => {
					const rest = s.hiddenLibrary.filter((k) => k !== key);
					return {
						hiddenLibrary: hidden ? [...rest, key].slice(-KEEP) : rest,
					};
				}),
			keptLibrary: [],
			keepLibrary: (key) =>
				set((s) => ({
					keptLibrary: [...s.keptLibrary.filter((k) => k !== key), key].slice(
						-KEEP,
					),
				})),
			starredLibrary: [],
			starLibrary: (key, starred = true) =>
				set((s) => {
					const rest = s.starredLibrary.filter((k) => k !== key);
					return {
						starredLibrary: starred ? [...rest, key].slice(-KEEP) : rest,
					};
				}),
			projectFolds: [],
			toggleProjectFold: (fold) =>
				set((s) => ({
					projectFolds: s.projectFolds.includes(fold)
						? s.projectFolds.filter((f) => f !== fold)
						: [...s.projectFolds, fold],
				})),
			projectRules: {},
			setProjectRule: (id, rule) =>
				set((s) => ({
					projectRules: put(s.projectRules, id, rule.trim() || null),
					// A new rule reads every task in no project again.
					ruleJudged: s.ruleJudged.filter((e) => !e.startsWith(`${id} `)),
				})),
			ruleJudged: [],
			markRuleJudged: (entries) =>
				set((s) => ({
					ruleJudged: [...s.ruleJudged, ...entries].slice(-KEEP),
				})),
			customStatuses: [],
			customTypes: [],
			customProjects: [],
			deletedProjects: [],
			setStatus: (key, status) =>
				set((s) => ({ statuses: put(s.statuses, key, status) })),
			setType: (key, type) => set((s) => ({ types: put(s.types, key, type) })),
			setProject: (key, project) =>
				set((s) => ({ projects: put(s.projects, key, project) })),
			setNote: (key, note) =>
				set((s) => ({ notes: put(s.notes, key, note.trim() || null) })),
			// Lining a row up again ends its wait: it's back to being yours.
			enqueue: (key) =>
				set((s) =>
					s.queue.includes(key)
						? s
						: {
								queue: [...s.queue, key].slice(-KEEP),
								waiting: drop(s.waiting, key),
							},
				),
			enqueueAt: (key, place) =>
				set((s) => ({
					queue: placeKey(s.queue, key, place),
					waiting: drop(s.waiting, key),
				})),
			// Off Up next ends a wait too: Done and Drop go through here.
			dequeue: (key) =>
				set((s) => ({
					queue: s.queue.filter((k) => k !== key),
					waiting: drop(s.waiting, key),
				})),
			move: (from, to) => set((s) => ({ queue: moveKey(s.queue, from, to) })),
			wait: (key, on, until, title) =>
				set((s) => ({
					queue: s.queue.filter((k) => k !== key),
					waiting: put(s.waiting, key, {
						on: on.trim(),
						until,
						setAt: Date.now(),
						...(title ? { title } : {}),
					}),
				})),
			unwait: (key, back = false) =>
				set((s) => ({
					waiting: drop(s.waiting, key),
					...(back ? { queue: placeKey(s.queue, key, "top") } : {}),
				})),
			wake: (today) => {
				const keys = wokenKeys(useTaskMeta.getState().waiting, today);
				if (!keys.length) return keys;
				set((s) => {
					let queue = s.queue;
					let waiting = s.waiting;
					// Oldest day placed last, so it ends on top.
					for (const key of [...keys].reverse()) {
						queue = placeKey(queue, key, "top");
						waiting = drop(waiting, key);
					}
					return { queue, waiting };
				});
				return keys;
			},
			addCustomOption: (kind, label) => {
				const state = useTaskMeta.getState();
				const { builtIn, list: listKey } = META_KINDS[kind];
				const added = addOption(builtIn, state[listKey], label);
				if (!added) return null;
				set({ [listKey]: added.list });
				return added.id;
			},
			renameCustomOption: (kind, id, label) => {
				const { builtIn, list: listKey } = META_KINDS[kind];
				const list = renameOption(
					builtIn,
					useTaskMeta.getState()[listKey],
					id,
					label,
				);
				if (list) set({ [listKey]: list });
				return !!list;
			},
			removeCustomOption: (kind, id) => {
				if (!isCustomOption(id)) return;
				const { list: listKey, map: mapKey } = META_KINDS[kind];
				set((s) => ({
					projectRules: drop(s.projectRules, id),
					[listKey]: s[listKey].filter((o) => o.id !== id),
					[mapKey]: Object.fromEntries(
						Object.entries(s[mapKey]).filter(([, v]) => v !== id),
					),
				}));
			},
		}),
		{ name: "odin-task-meta" },
	),
);
