import { posix, win32 } from "node:path";
import stripAnsi from "strip-ansi";

/**
 * What `claude auth login` says in its terminal, for the host's sign-in
 * (claude-token.ts) and this computer's (system.ts).
 */

/**
 * A sign-in under way that waits on the user: the page to approve on and
 * whether Claude asks for the code that page may show.
 */
export interface ClaudeSignInPrompt {
	url: string;
	awaitingCode: boolean;
}

/** What the sign-in waits on, or null while Claude hasn't printed its link yet. */
export function signInPrompt(output: string): ClaudeSignInPrompt | null {
	const url = signInLink(output);
	return url ? { url, awaitingCode: asksForCode(output) } : null;
}

/**
 * Runs `start`, which ends the run before it, so a second sign-in (its link
 * expired, its tab was closed) replaces the first. A caller still waiting on
 * the replaced run gets the new one's result, not the error of being ended.
 */
export function newestRun<T>(start: () => Promise<T>): () => Promise<T> {
	let latest: Promise<T>;
	return async () => {
		latest = start();
		for (;;) {
			const run = latest;
			await run.catch(() => {});
			if (run === latest) return run;
		}
	};
}

/** Where `claude` may be on PATH: on Windows it is claude.exe or claude.cmd. */
export function claudeOnPath(
	pathEnv: string,
	platform: NodeJS.Platform,
): string[] {
	const windows = platform === "win32";
	const names = windows ? ["claude.exe", "claude.cmd", "claude"] : ["claude"];
	const { join: joinPath, delimiter } = windows ? win32 : posix;
	return pathEnv
		.split(delimiter)
		.filter(Boolean)
		.flatMap((dir) => names.map((name) => joinPath(dir, name)));
}

/** The sign-in page from `claude auth login`'s "If the browser didn't open, visit: <url>" line. */
export function signInLink(output: string): string | null {
	// A cursor move between the link and what follows separates them as a space would.
	const text = stripAnsi(output.replaceAll("\x1b", " \x1b"));
	return text.match(/visit:\s*(https:\/\/\S+)\s/)?.[1] ?? null;
}

/** Claude waits at "Paste code here if prompted >" for the code the sign-in page shows. */
export function asksForCode(output: string): boolean {
	return /Paste code here/i.test(stripAnsi(output));
}
