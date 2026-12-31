import { toast } from "@odin/ui/sonner";
import { useDangerMode } from "renderer/stores/danger-mode";
import { useSimpleMode } from "renderer/stores/simple-mode";
import { create } from "zustand";
import type { AllItem } from "../all/all-items";
import type { TaskRows } from "../all/TaskTable";
import type { SessionContext } from "../components/SessionContextDialog";
import type { StartWith } from "./TaskHelpers";
import type { SimpleRow } from "./use-simple-rows";

/**
 * Tasks you pressed Start on whose session is not up yet, by row key. A launch
 * takes seconds, and the list shows the task as started from the click on.
 */
export const useStartingTasks = create<{ keys: readonly string[] }>(() => ({
	keys: [],
}));

/** Starts a session on a task, which counts as in progress from this call on. */
export async function launchTask(
	item: AllItem,
	tasks: Pick<TaskRows, "start" | "refreshSessions">,
	context: SessionContext,
): ReturnType<TaskRows["start"]> {
	const { setState } = useStartingTasks;
	setState(({ keys }) => ({ keys: [...keys, item.key] }));
	try {
		const started = await tasks.start(item, undefined, context);
		// Until the list of live sessions has it, the task would drop to To do.
		if (started.ok) await tasks.refreshSessions();
		return started;
	} catch (error) {
		const why = error instanceof Error ? error.message : String(error);
		toast.error(why);
		return { ok: false, error: why };
	} finally {
		setState(({ keys }) => {
			const at = keys.indexOf(item.key);
			return { keys: keys.filter((_, index) => index !== at) };
		});
	}
}

/** Starts a session on a task that has none, with what its switches say. False when it did not start. */
export async function startTask(
	{ key, item }: SimpleRow,
	tasks: TaskRows,
	{ autopilot, onHost }: StartWith,
	note = "",
): Promise<boolean> {
	if (!item) return false;
	const started = await launchTask(item, tasks, {
		guidelines: note,
		images: [],
		onHost,
	});
	if (!started.ok) return false;
	if (autopilot) useDangerMode.getState().toggle(started.paneId, true);
	useSimpleMode.getState().setWhen(key, "today");
	return true;
}
