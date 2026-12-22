import { isOnce, isValidCron, nextRun } from "shared/cron";
import { profileOf } from "shared/odin-profile";
import {
	isAutomation,
	type OdinTask,
	parseTask,
	taskText,
	useOdinTasks,
} from "./useOdinTasks";

/** useMyTasks().add: text, cron, repo - in the active profile, returns the id. */
type AddTask = (
	text: string,
	cron?: string,
	repo?: string,
) => string | undefined;

/**
 * action=schedule: a new row on Automations → Schedules, the same one its
 * "Add automation" button makes - a task with a cron - plus the row's own
 * "On this Mac" and tag controls. `cron` is required: without it this would be
 * an ordinary task, which is action=add.
 */
export function addSchedule(
	args: Record<string, string>,
	add: AddTask,
): string {
	if (!args.text?.trim()) return "Need text.";
	const cron = args.cron?.trim() ?? "";
	if (!cron) return "Need cron (five fields, e.g. 0 9 * * 1-5, or @daily).";
	if (!isValidCron(cron)) return badCron(cron);
	const id = add(args.text, cron, args.repo || undefined);
	if (!id) return "Need text.";
	const store = useOdinTasks.getState();
	if (args.here === "true") store.setHere(id, true);
	const tags = tagList(args.tags);
	if (tags.length) store.setTags(id, tags);
	if (args.paused === "true") store.setPaused(id, true);
	const task = useOdinTasks.getState().tasks.find((t) => t.id === id);
	return JSON.stringify({ added: task?.title, ...(task && described(task)) });
}

const badCron = (cron: string) =>
	`"${cron}" is not a cron: five fields (minute hour day month weekday) or @hourly/@daily/@weekly/@monthly.`;

const tagList = (tags = ""): string[] =>
	tags
		.split(",")
		.map((tag) => tag.trim().replace(/^#/, ""))
		.filter(Boolean);

/** A schedule's settings and its next run, as every answer here gives them. */
function described(task: OdinTask) {
	const cron = task.cron ?? "";
	const next = task.paused ? null : nextRun(cron);
	return {
		id: task.id,
		cron,
		next: next ? next.toISOString() : null,
		// In local time, the words to confirm it in: "Thu 20 Nov, 09:00".
		nextLocal: next
			? next.toLocaleString(undefined, {
					weekday: "short",
					day: "numeric",
					month: "short",
					hour: "2-digit",
					minute: "2-digit",
				})
			: null,
		once: isOnce(cron),
		here: task.here ?? false,
		tags: task.tags ?? [],
		paused: task.paused ?? false,
	};
}

const schedulesOf = (profileId: string) =>
	useOdinTasks
		.getState()
		.tasks.filter(
			(task) => isAutomation(task) && profileOf(task.profileId) === profileId,
		);

/** action=schedules: a profile's schedules, each with its whole prompt as `text`. */
export const listSchedules = (profileId: string): string =>
	JSON.stringify(
		schedulesOf(profileId).map((task) => ({
			title: task.title,
			text: taskText(task),
			...described(task),
		})),
	);

/**
 * action=schedule with an `id`: what the Edit schedule dialog and the row's
 * buttons change. Only what is passed changes, and nothing does when any of it
 * is wrong.
 */
export function editSchedule(
	args: Record<string, string>,
	profileId: string,
): string {
	const task = schedulesOf(profileId).find((each) => each.id === args.id);
	if (!task)
		return "No schedule has that id - list them with action=schedules.";
	const { text, tags, paused, here } = args;
	const cron = args.cron?.trim();
	if ([text, cron, tags, paused, here].every((value) => value === undefined))
		return "Nothing to change: pass text, cron, tags, paused or here.";
	// The store takes an empty text as a delete.
	if (text !== undefined && !parseTask(text).title)
		return "Not changed: text is empty. It replaces the whole prompt.";
	if (cron !== undefined && !isValidCron(cron)) return badCron(cron);
	const store = useOdinTasks.getState();
	if (text !== undefined) store.edit(task.id, text);
	if (cron !== undefined) store.setCron(task.id, cron);
	if (tags !== undefined) store.setTags(task.id, tagList(tags));
	if (paused !== undefined) store.setPaused(task.id, paused === "true");
	if (here !== undefined) store.setHere(task.id, here === "true");
	const saved = schedulesOf(profileId).find((each) => each.id === task.id);
	return JSON.stringify({
		saved: saved?.title,
		...(saved && described(saved)),
	});
}
