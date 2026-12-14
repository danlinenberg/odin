import { TRPCError } from "@trpc/server";

/**
 * A started task's paneId, which the phone opens. A launch that failed is an
 * error the phone shows (`saved`: said first, for a task that was added), not
 * a form that closes on nothing. {} when the window answered in words:
 * nothing found to start.
 */
export function startedPane(text: string, saved = ""): { paneId?: string } {
	let answer: { paneId?: unknown; error?: unknown };
	try {
		answer = JSON.parse(text);
	} catch {
		return {};
	}
	if (typeof answer.error === "string")
		throw new TRPCError({
			code: "PRECONDITION_FAILED",
			message: saved + answer.error,
		});
	return typeof answer.paneId === "string" ? { paneId: answer.paneId } : {};
}

/**
 * The phone's Tasks: my own tasks as the desktop's Tasks > All lists them,
 * every one not Done, less those with a session open now (those are on the
 * Board). A task whose session ended and was never marked Done is still open
 * on the desktop, so it is listed here too.
 */
export function waitingTasks<T extends { started: boolean }>(tasks: T[]): T[] {
	return tasks.filter((task) => !task.started);
}
