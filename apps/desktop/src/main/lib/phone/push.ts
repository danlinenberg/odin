import { recentlyEnded } from "shared/recently-ended";
import { CHECK_MS, createPusher } from "./push-send";
import { devices, setPush } from "./trust";

/**
 * Keeps the iPhone's lock screen widget current: when the sessions whose turn
 * ended in the last hour change (one ends, or you answer one), each paired
 * phone gets a silent push with their end times - times only, never a title,
 * since the push goes through Apple. Odin's relay signs it with the App Store
 * app's APNs key (packages/odin-relay/src/push.ts), so nobody sets up a key.
 * The widget counts each one down an hour after it ended by itself, so aging
 * out needs no push. When a turn ends that the phone hasn't heard of, the push
 * also shows a banner with only the count ("2 sessions are waiting on you").
 * With this computer away, the remote host sends them (host/push.ts).
 */

let timer: ReturnType<typeof setInterval> | null = null;

/** The end times the widget counts: what the phone's board would list as recently ended. */
export async function endedTimes(now = Date.now()): Promise<number[]> {
	// Loaded here: the board pulls in Electron, which the phone's tests run without.
	const { loadSessions } = await import("main/lib/tray");
	const { activeProfileId } = await import("lib/trpc/routers/odin-config");
	const sessions = await loadSessions(true, activeProfileId());
	return recentlyEnded(sessions, now).map((s) => s.statusAt);
}

const pusher = createPusher({
	phones: devices,
	ended: endedTimes,
	answered: (key, target, answer) => {
		if ("gone" in answer) setPush(key, null);
		else if (target.sandbox === undefined)
			setPush(key, { ...target, sandbox: answer.sent === "sandbox" });
	},
});

/** A phone just sent its token: its widget gets the current count on the next check. */
export const pushSoon = pusher.soon;

/** Runs while phone access is on. */
export function startPush(): void {
	if (timer) return;
	timer = setInterval(() => void pusher.check().catch(() => {}), CHECK_MS);
}

export function stopPush(): void {
	if (timer) clearInterval(timer);
	timer = null;
	pusher.told(null);
}
