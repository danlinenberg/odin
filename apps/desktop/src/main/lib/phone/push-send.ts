import { sealText } from "@odin/channel";
import type { PushTarget } from "./trust";

/**
 * The iPhone pushes' shared half: Odin on this computer (push.ts) and the
 * phone server on a remote host (host/push.ts) both send through here. No
 * Electron in it, since the host runs it too.
 */

/**
 * Always Odin's own relay, also for someone who runs their own for the
 * channel: only it holds the app's APNs key. A test points it elsewhere.
 */
export const pushRelay = { url: "https://3-76-62-130.sslip.io/push" };

export const CHECK_MS = 15_000;
/** iOS drops silent pushes that come too often; changes inside a minute go out together. */
const MIN_GAP_MS = 60_000;

export type PushAnswer = { sent: "production" | "sandbox" } | { gone: true };

/** A session whose turn ended in the last hour; `title` only when you drive it from the phone. */
export type Ended = { at: number; forPhone: boolean; title?: string };

/** The names one notification lists, and how much of each: Apple takes 4 KB in all. */
const NAMED = 4;
const TITLE_CHARS = 100;

/** What the notification says of the sessions whose turn just ended, newest first. */
export function pushText(titles: string[]): { title: string; body: string } {
	const names = titles.map((title) => {
		const chars = [...(title.replace(/\s+/g, " ").trim() || "A session")];
		return chars.length > TITLE_CHARS
			? `${chars.slice(0, TITLE_CHARS - 1).join("")}…`
			: chars.join("");
	});
	const [first = "A session"] = names;
	if (names.length < 2) return { title: first, body: "Waiting on you" };
	const more = names.length - NAMED;
	return {
		title: `${names.length} sessions are waiting on you`,
		body: [
			...names.slice(0, NAMED),
			...(more > 0 ? [`and ${more} more`] : []),
		].join("\n"),
	};
}

/**
 * One push through the relay. `sent` names the APNs that took it (an Xcode
 * build's token is the sandbox's); `gone`: the app was deleted. `waiting`
 * shows a banner that says so many sessions wait; 0 is a silent push.
 * `titles`, the sessions that just ended, go sealed for the phone alone: the
 * relay and Apple see the count.
 */
export async function sendPush(
	target: PushTarget,
	ended: number[],
	waiting = 0,
	titles: string[] = [],
): Promise<PushAnswer | null> {
	const answer = await fetch(pushRelay.url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			token: target.token,
			ended,
			sandbox: target.sandbox,
			alert: waiting > 0,
			waiting,
			sealed:
				target.seal && waiting > 0 && titles.length > 0
					? sealText(
							new Uint8Array(Buffer.from(target.seal, "base64")),
							JSON.stringify(pushText(titles)),
						)
					: undefined,
		}),
		signal: AbortSignal.timeout(20_000),
	});
	if (answer.status === 410) return { gone: true };
	if (!answer.ok) {
		console.warn(`[phone-push] relay answered ${answer.status}`);
		return null;
	}
	const { sent } = (await answer.json()) as { sent?: string };
	return sent === "sandbox" || sent === "production" ? { sent } : null;
}

type Phone = { key: string; push?: PushTarget };

/** Tells the phones when the end times change, with a banner when one you drive from the phone is new. */
export function createPusher(source: {
	phones: () => Phone[];
	ended: () => Promise<Ended[]>;
	answered: (key: string, target: PushTarget, answer: PushAnswer) => void;
}) {
	let lastSent = "";
	let lastAt = 0;
	/** The newest end time told; null until the first check, which only sets it (no banner for turns from before Odin started). */
	let lastNewest: number | null = null;

	return {
		async check(): Promise<void> {
			const phones = source.phones().filter((d) => d.push);
			if (phones.length === 0) return;
			const turns = await source.ended();
			const ended = turns.map((turn) => turn.at);
			const signature = ended.join(",");
			if (signature === lastSent || Date.now() - lastAt < MIN_GAP_MS) return;
			lastSent = signature;
			lastAt = Date.now();
			const forPhone = turns.filter((turn) => turn.forPhone);
			const newest = Math.max(0, ...forPhone.map((turn) => turn.at));
			const told = lastNewest;
			const fresh =
				told === null ? [] : forPhone.filter((turn) => turn.at > told);
			const waiting = fresh.length > 0 ? forPhone.length : 0;
			const titles = fresh.map((turn) => turn.title ?? "");
			lastNewest = Math.max(lastNewest ?? 0, newest);
			for (const phone of phones) {
				if (!phone.push) continue;
				const answer = await sendPush(phone.push, ended, waiting, titles).catch(
					(error) => {
						console.warn("[phone-push]", error);
						return null;
					},
				);
				if (answer) source.answered(phone.key, phone.push, answer);
			}
		},
		/** The next check sends the count again, changed or not. */
		soon(): void {
			lastSent = "";
			lastAt = 0;
		},
		/** Turns that ended up to `at` are told already: no banner for them. */
		told(at: number | null): void {
			lastSent = "";
			lastNewest = at;
		},
	};
}
