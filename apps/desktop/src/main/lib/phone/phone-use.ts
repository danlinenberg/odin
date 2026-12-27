import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * When the phone last drove each session (started it, replied, answered its
 * question): only those notify the phone when a turn ends. No Electron in
 * it, since the remote host keeps its own too (host/router.ts).
 */

/** Work from the phone this long ago is over: the session no longer notifies. */
export const PHONE_USE_MS = 12 * 60 * 60_000;

/** Whether a turn that ended at `endedAt` is one to notify the phone of. */
export const endedForPhone = (endedAt: number, usedAt: number | undefined) =>
	usedAt !== undefined && endedAt > usedAt && endedAt - usedAt < PHONE_USE_MS;

/** The file is read at each call, so a test can move it. */
export function createPhoneUse(file: () => string) {
	const all = (): Record<string, number> => {
		try {
			return JSON.parse(readFileSync(file(), "utf8"));
		} catch {
			return {};
		}
	};
	return {
		all,
		mark(id: string, now = Date.now()): void {
			const recent = Object.entries(all()).filter(
				([, at]) => now - at < PHONE_USE_MS,
			);
			try {
				mkdirSync(dirname(file()), { recursive: true, mode: 0o700 });
				writeFileSync(
					file(),
					JSON.stringify({ ...Object.fromEntries(recent), [id]: now }),
					{ mode: 0o600 },
				);
			} catch (error) {
				// A missed notification must not stop the reply itself.
				console.warn("[phone-push] could not keep the phone's use:", error);
			}
		},
	};
}
