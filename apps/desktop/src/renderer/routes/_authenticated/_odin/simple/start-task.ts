import { useDangerMode } from "renderer/stores/danger-mode";
import { useSimpleMode } from "renderer/stores/simple-mode";
import type { TaskRows } from "../all/TaskTable";
import type { StartWith } from "./TaskHelpers";
import type { SimpleRow } from "./use-simple-rows";

/** Starts a session on a task that has none, with what its switches say. False when it did not start. */
export async function startTask(
	{ key, item }: SimpleRow,
	tasks: TaskRows,
	{ autopilot, onHost }: StartWith,
	note = "",
): Promise<boolean> {
	if (!item) return false;
	const started = await tasks.start(item, undefined, {
		guidelines: note,
		images: [],
		onHost,
	});
	if (!started.ok) return false;
	if (autopilot) useDangerMode.getState().toggle(started.paneId, true);
	useSimpleMode.getState().setWhen(key, "today");
	return true;
}
