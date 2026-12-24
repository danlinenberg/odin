import { hostPorts } from "../../remote-host/host-service";
import { CHECK_MS, createPusher } from "../push-send";
import type { Trust } from "../trust";
import { askedSince, endedTimes } from "./router";

/**
 * The iPhone's notification and lock screen count with the laptop away: its
 * Odin sends them while it is up (../push.ts), and this host does for the
 * sessions here while it is asleep, closed or offline. The phones' push
 * tokens come with the laptop's list of paired phones.
 */

/** Any answer through the laptop's tunnel means its Odin is up. A test swaps it. */
export const laptop = {
	up: (): Promise<boolean> =>
		fetch(
			`http://127.0.0.1:${hostPorts(process.getuid?.() ?? 0).tunnel}/health`,
			{ signal: AbortSignal.timeout(5_000) },
		).then(
			() => true,
			() => false,
		),
};

/** One slow answer isn't the laptop being away, and both would notify. */
const MISSES = 2;

export function createHostPush(trust: Pick<Trust, "phones">) {
	/** Tokens of phones that deleted the app: the list here is the laptop's to change. */
	const gone = new Set<string>();
	const pusher = createPusher({
		phones: () =>
			trust.phones().filter((d) => d.push && !gone.has(d.push.token)),
		ended: endedTimes,
		answered: (_key, target, answer) => {
			if ("gone" in answer) gone.add(target.token);
		},
	});
	let misses = 0;
	// Turns from before this server started notify no one.
	pusher.told(Date.now());
	return async function tick(): Promise<void> {
		const at = Date.now();
		if (await laptop.up()) {
			misses = 0;
			// The laptop tells the phone of every turn up to now.
			pusher.told(at);
			askedSince.clear();
			return;
		}
		if (++misses >= MISSES) await pusher.check();
	};
}

/** Runs while the phone server does. */
export function startHostPush(trust: Pick<Trust, "phones">): () => void {
	const tick = createHostPush(trust);
	const timer = setInterval(
		() => void tick().catch((error) => console.warn("[phone-push]", error)),
		CHECK_MS,
	);
	return () => clearInterval(timer);
}
