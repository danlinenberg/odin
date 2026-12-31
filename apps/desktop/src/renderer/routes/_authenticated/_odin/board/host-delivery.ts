import {
	agentOnScreen,
	awaitsAwsSignIn,
	claudeDrawn,
	claudeSetup,
	reconnectStopped,
	remoteConnectLine,
} from "shared/odin-screen-status";

/** What delivery needs from the pane, injected so tests run on a fake clock. */
export type HostDeps = {
	readScreen: () => Promise<string>;
	sleep: (ms: number) => Promise<void>;
	/** The pane is still open. */
	alive: () => boolean;
	/** Types `text`, if any, then presses Enter in the pane. */
	enter: (text?: string) => Promise<void>;
};

/** A message on its way into a remote session's Claude. */
export type HostMessage = {
	/** Pastes and types it into the PTY. */
	type: () => Promise<void>;
	/** Claude took it: a new user row, or the message in its queue. */
	arrived: () => boolean;
	/** The bubble says it waits for the host (on), or that it went in (off). */
	waiting: (on: boolean) => void;
	/** It never reached Claude: the bubble says Not delivered. */
	lost: () => void;
	/**
	 * Restarts the session with the message as its opening one, instead of
	 * Not delivered. False when it won't (attachments, or it restarted lately).
	 */
	restart?: () => boolean;
	/**
	 * The message as plain keys for the stopped prompt's one-line read, when
	 * it fits there. Claude then restarts with it, instead of restarting and
	 * only then getting it typed. Set only where `arrived` reads the transcript.
	 */
	line?: string;
};

/** Text the stopped prompt's `read` takes as typed: one line, no tabs or escapes. */
export function promptLine(text: string): string | undefined {
	const line = text.trim();
	// biome-ignore lint/suspicious/noControlCharactersInRegex: keys the shell would act on
	return line && !/[\x00-\x1f\x7f]/.test(line) ? line : undefined;
}

/** Claude's own screen is up, after the last connect line. */
export function hostReady(screen: string): boolean {
	return claudeDrawn(screen) && !remoteConnectLine(screen);
}

/**
 * The run script's prompt after it stopped an idle Claude (`runScript` in
 * main/lib/remote-host/session.ts). Enter there resumes the conversation.
 */
export function idleStopped(screen: string): boolean {
	return /Odin stopped (?:Claude|the session) here after .* with no output/.test(
		screen,
	);
}

/**
 * The keys that answer one of Claude's menus (a question, a plan). A Claude
 * the run script stopped has no menu: its number landed in the stopped
 * prompt, where nothing took it, and the card stayed up. There the answer
 * goes in as words (after Ctrl+U, which clears a number typed before) and
 * Enter, so Claude resumes with it; with no words, Enter alone resumes it.
 */
export function menuAnswerKeys(
	screen: string,
	keys: string[],
	text?: string,
): string[] {
	if (!idleStopped(screen)) return keys;
	const line = text && promptLine(text);
	return line ? ["\x15", line, "\r"] : ["\r"];
}

/**
 * Nothing on screen says the host is away - no connect line, no idle stop, no
 * first-run dialog to type into - and the session is there (its tmux, Claude's
 * chrome) or the screen can't be read at all.
 */
export function hostNotAway(screen: string): boolean {
	return (
		!remoteConnectLine(screen) &&
		!idleStopped(screen) &&
		!claudeSetup(screen) &&
		(screen === "" || agentOnScreen(screen))
	);
}

/**
 * The pane waits on you, not on the host: an AWS sign-in to approve, or a
 * reconnect that stopped until you pick Retry. Time there doesn't count
 * against WAIT_MAX_MS, so a reply sent before you signed in still goes in.
 */
export function waitsOnYou(screen: string): boolean {
	const line = remoteConnectLine(screen);
	return (
		!!line?.startsWith("Blocked:") ||
		awaitsAwsSignIn(line) ||
		reconnectStopped(line)
	);
}

const POLL_MS = 500;
/** Enter again if the stopped prompt is still up this long after the last one. */
const WAKE_RETRY_MS = 15_000;
/** A host rebooting after it ran out of memory takes minutes, not seconds. */
const WAIT_MAX_MS = 30 * 60_000;
/** Claude logs a message the moment it takes it, as a turn or queued. */
const ARRIVE_MS = 10_000;
/** A message Claude restarted with shows once its resume has read the conversation. */
const WOKE_ARRIVE_MS = 60_000;
/**
 * How long after a send a drop still counts against it: the helper notices a
 * dead connection after three missed 10s keepalives, then says so.
 */
const DROP_WATCH_MS = 45_000;
/** After a reconnect, time for the transcript to catch up before typing again. */
const SETTLE_MS = 3_000;
/**
 * How long a host that isn't away may still not read as ready before the
 * reply goes in anyway: a screen the daemon can't read, or Claude drawn in a
 * way `hostReady` misses, held every reply at "Waiting for the host" while
 * typing in the terminal worked. Whether Claude took it decides the bubble.
 */
const UNSURE_MS = 20_000;

const read = (deps: HostDeps) => deps.readScreen().catch(() => "");

/**
 * Until Claude is drawn on the host, or the host stayed there UNSURE_MS
 * without reading as ready; false when the pane closed or it never came. A
 * Claude stopped for being idle never comes back on its own: Enter resumes it,
 * and the message goes in once it is drawn, multi-line or not.
 */
async function untilReady(
	deps: HostDeps,
	line?: string,
): Promise<false | "ready" | "sent"> {
	let sent = false;
	let woke = -WAKE_RETRY_MS;
	let unsure = 0;
	// `waited` is the clock the idle wake runs on; `away` only the time the
	// host was away on its own. Time the pane waits on you is not counted:
	// a reply sent before an expired AWS sign-in gave up after 30 minutes,
	// and never went in once you signed in and the session reconnected.
	let away = 0;
	for (let waited = 0; away < WAIT_MAX_MS; waited += POLL_MS) {
		if (!deps.alive()) return false;
		const screen = await read(deps);
		if (hostReady(screen)) return sent ? "sent" : "ready";
		if (!waitsOnYou(screen)) away += POLL_MS;
		unsure = hostNotAway(screen) ? unsure + POLL_MS : 0;
		if (unsure > UNSURE_MS) return sent ? "sent" : "ready";
		if (idleStopped(screen) && waited - woke >= WAKE_RETRY_MS) {
			woke = waited;
			// The message itself, once: the prompt hands it to the restarted Claude.
			const text = sent ? undefined : line;
			await deps.enter(text).then(
				() => {
					if (text) sent = true;
				},
				() => undefined,
			);
		}
		await deps.sleep(POLL_MS);
	}
	return false;
}

async function arrivedWithin(
	message: HostMessage,
	deps: HostDeps,
	ms: number,
): Promise<boolean> {
	for (let waited = 0; waited < ms; waited += POLL_MS) {
		if (message.arrived()) return true;
		await deps.sleep(POLL_MS);
	}
	return message.arrived();
}

/** Each pane's deliveries, one after another: two replies typed at once interleave. */
const lines = new Map<string, Promise<unknown>>();

export function inLine<T>(paneId: string, job: () => Promise<T>): Promise<T> {
	const run = (lines.get(paneId) ?? Promise.resolve()).then(job, job);
	const tail = run.catch(() => undefined);
	lines.set(paneId, tail);
	void tail.then(() => {
		if (lines.get(paneId) === tail) lines.delete(paneId);
	});
	return run;
}

type Outcome = "took" | "lost" | "gone";

async function typeWhenReady(
	message: HostMessage,
	deps: HostDeps,
	again: boolean,
): Promise<Outcome> {
	let waited = false;
	if (!hostReady(await read(deps))) {
		waited = true;
		message.waiting(true);
		const ready = await untilReady(deps, again ? undefined : message.line);
		if (!ready) return "gone";
		// Claude restarted with it: typing it too would send it twice.
		if (
			ready === "sent" &&
			(await arrivedWithin(message, deps, WOKE_ARRIVE_MS))
		) {
			message.waiting(false);
			return "took";
		}
	}
	// Claude may have taken it while this waited: its transcript was out of
	// reach while the connection was down, or the session came back with the
	// message as its prompt (a Resume or restart carrying the reply). Typing
	// it then sent it to Claude twice.
	const settle = again || waited;
	if (settle) await deps.sleep(SETTLE_MS);
	message.waiting(false);
	if (settle && message.arrived()) return "took";
	await message.type();
	return (await arrivedWithin(message, deps, ARRIVE_MS)) ? "took" : "lost";
}

/**
 * Types a reply into a remote session's Claude. While the pane reaches the
 * host (a dropped connection, tmux restarted, the host rebooting) the PTY
 * has no Claude in it: what goes in meanwhile lands in the connect step and
 * is lost. So the reply waits for Claude's screen, behind any reply sent
 * before it. One typed into a connection that dropped right after goes in
 * again once the host is back, unless Claude took it; one that still never
 * arrives reads Not delivered.
 */
export async function deliverOnHost(
	paneId: string,
	message: HostMessage,
	deps: HostDeps,
): Promise<void> {
	// Behind an earlier reply still on its way: it waits too.
	if (lines.has(paneId)) message.waiting(true);
	const first = await inLine(paneId, () => typeWhenReady(message, deps, false));
	if (first === "took") return;
	// The host is up but Claude didn't take it (stuck after a compaction, say):
	// restart it with the message, as a local session does.
	if (
		first === "lost" &&
		!remoteConnectLine(await read(deps)) &&
		message.restart?.()
	)
		return;
	message.lost();
	if (first === "gone") return;
	for (let waited = 0; waited < DROP_WATCH_MS; waited += POLL_MS) {
		if (message.arrived()) return;
		if (remoteConnectLine(await read(deps))) {
			message.waiting(true);
			const again = await inLine(paneId, () =>
				typeWhenReady(message, deps, true),
			);
			if (again === "lost" && message.restart?.()) return;
			if (again !== "took") message.lost();
			return;
		}
		await deps.sleep(POLL_MS);
	}
}
