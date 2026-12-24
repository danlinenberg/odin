import { type AllItem, bandOf } from "../all/all-items";

/** Cards a column can hold and still read as a short list. */
const SHORT_LIST = 8;

/**
 * What the board's To do column shows of the tasks nobody started: your Up
 * next in its order, then what is due or asked now, then today. The later
 * ones and the overflow stay in Tasks, the full inbox. Tasks waiting on
 * someone else are left out.
 */
export function toDoList(
	items: AllItem[],
	state: {
		queue: string[];
		isParked: (key: string) => boolean;
		isDue: (item: AllItem) => boolean;
		isReading: (key: string) => boolean;
		now: number;
		/** A new user has no Tasks screen yet, so nothing is held back for it. */
		all?: boolean;
	},
): { shown: AllItem[]; more: number } {
	const open = items.filter((item) => !state.isParked(item.key));
	const byKey = new Map(open.map((item) => [item.key, item]));
	const queued = state.queue.flatMap((key) => byKey.get(key) ?? []);
	const inQueue = new Set(queued);
	const bands = Map.groupBy(
		open.filter((item) => !inQueue.has(item)),
		(item) =>
			bandOf(item, state.isDue(item), state.now, state.isReading(item.key)),
	);
	const ordered = [
		...queued,
		...(bands.get("now") ?? []),
		...(bands.get("today") ?? []),
		...(state.all ? (bands.get("later") ?? []) : []),
	];
	const shown = ordered.slice(0, state.all ? 50 : SHORT_LIST);
	return { shown, more: open.length - shown.length };
}
