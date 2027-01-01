import type { PaneStatus } from "./tabs-types";

/**
 * How much of the screen gets a vote. Claude paints its spinner, its dialogs
 * and its status line in the last handful of lines; everything above is
 * transcript, and transcript is just text the agent happened to print. Reading
 * the whole screen let that text outvote the UI: a session sitting at its
 * prompt read as Working because the agent had written "esc to interrupt" in a
 * sentence, and a working session read as Needs you whenever a test file
 * containing "Do you want" was on screen.
 *
 * Counted from the input box rather than from the bottom of the screen,
 * because the bottom of the screen moves: the status line, and one row per
 * running background agent, sit *below* the box, and with a fleet of them the
 * spinner fell off the top of a window measured from the end. That read a
 * mid-turn session as Needs you, the Start hooks read it back as Working, and
 * cards flipped every few seconds all turn.
 */
const FOOTER_LINES = 10;

/**
 * The horizontal rules Claude draws above and below its input box - the seam
 * between transcript and chrome. Matched on the run of box-drawing characters
 * so an indented or padded row still counts.
 */
const RULE = /^[\s]*[─━]{10,}[\s]*$/;

/**
 * The top edge of the /btw side-question panel. While it's open Claude draws
 * no input box, no status line and no "…(" spinner - this edge is the only
 * chrome left, and missing it read every /btw as Claude gone from the PTY.
 */
const BTW_EDGE = /^[\s]*▔{10,}[\s]*$/;

/**
 * Claude's first-run setup - the splash, the text-style picker, the folder
 * trust question, the bypass-permissions warning. None of it draws the input
 * box or a status line, so a fresh machine's first session read as Claude
 * gone: the card offered Resume and the drawer hid the terminal behind
 * "Starting session...", with the question nobody could see.
 */
const SETUP =
	/Welcome to Claude Code|Choose the text style|Do you trust the files in this folder|Is this a project you created or one you trust|Bypass Permissions mode/;

/**
 * A remote session's pane before it reaches the host: SSM and ssh take 10s or
 * more, and an expired AWS sign-in waits on you. Read as Claude gone, the drawer
 * offered Resume again, and the next click killed the connect in progress.
 */
/**
 * The status bar of a remote session's tmux (`[odin-<id>:...`). It is there
 * only while the session's run script or its Claude is running - the tmux
 * session ends with Claude - so a pane showing it still has its session, even
 * before Claude draws (clone, worktree, start). Read as Claude gone, the card
 * flipped between Idle with Resume and "Starting session..." every few seconds.
 */
const REMOTE_TMUX_BAR = /^\[odin-[A-Za-z0-9_-]+:/m;

// Any of the helper's connect lines, not only the first: a pane retrying for
// a while has scrolled "connecting to" off the screen.
const REMOTE_CONNECTING =
	/^Odin: (connecting to |connection lost|could not (re)?connect|could not attach|(Stopped|stopped) reconnecting|AWS sign-in approved|(Still b|B)locked)/m;

/**
 * The spinner line, which is the only thing on screen that says "mid-turn":
 *
 *   ✳ Calculating… (11m 48s · ↓ 40.9k tokens · thought for 1s)
 *   ✻ Cogitating… (5m 0s · ↑ 12.1k tokens · esc to interrupt)
 *
 * Match the "…(" that opens the counter, not the hint inside it. The hint text
 * drifts between Claude versions - "esc to interrupt" in one, "thought for 1s"
 * in the next - and keying on it called every working session Needs you, so
 * cards flipped Working → Needs you → Working for a whole turn as the hooks
 * and this classifier corrected each other every few seconds. The finished
 * line ("✻ Cooked for 1m 30s") has no ellipsis and no counter, so it doesn't
 * match. `[ \t]` rather than `\s`: a transcript line that Claude truncated
 * with "…" must not pair up with a "(" on the line below it.
 */
export const SPINNER = /…[ \t]*\(|esc to interrupt/i;

/**
 * What a Claude session's terminal screen says it's doing, for board cards
 * whose agent hooks went missing. Hooks are the fast path; this is the one
 * that can't silently stop firing, because the screen is always there.
 *
 * Returns undefined when the screen doesn't look like any of the three - an
 * unrecognised screen must leave the hook-driven status alone rather than
 * guess.
 */
function footerOf(screen: string): string {
	// Bare \r shows up in raw PTY history, where a split on \n alone would fold
	// the whole screen onto one line and hand the transcript its vote back.
	const lines = screen.split(/\r\n|\n|\r/).filter((line) => line.trim());
	// The input box is the last pair of rules; take the window from its top
	// edge, and everything below it, so however many agent rows are running
	// they can't push the spinner out. No box on screen (a bare shell, a
	// snapshot caught mid-repaint) falls back to the bottom of the screen.
	const rules = lines.flatMap((line, i) => (RULE.test(line) ? [i] : []));
	const boxTop = rules.length >= 2 ? rules[rules.length - 2] : lines.length;
	return lines.slice(Math.max(0, boxTop - FOOTER_LINES)).join("\n");
}

/**
 * Claude paints a run of spaces as "cursor forward" (ESC[nC). An ANSI strip
 * drops it and glues the words: "bypass permissions on" reads
 * "bypasspermissionson", the idle prompt goes unseen, and the raven waited out
 * its timeout without typing the question. Call before stripping.
 */
export const spacesForCursorForward = (ansi: string): string =>
	// biome-ignore lint/suspicious/noControlCharactersInRegex: matching ESC is the point
	ansi.replace(/\x1b\[(\d*)C/g, (_, n) => " ".repeat(Number(n) || 1));

/**
 * What the agent is doing right now, from its spinner line, for the phone's
 * session view: "✻ Cogitating… (5m 0s · ↑ 12.1k tokens · esc to interrupt)"
 * reads "Cogitating… 5m 0s". Undefined when no spinner is on screen.
 */
export function odinActivity(screen: string): string | undefined {
	const line = footerOf(screen)
		.split("\n")
		.findLast((each) => SPINNER.test(each));
	const match = line?.match(/([A-Za-z][\w ]*…)[ \t]*\(([^·)]*)/);
	if (!match?.[1]) return undefined;
	const elapsed = match[2]?.trim();
	return elapsed ? `${match[1]} ${elapsed}` : match[1];
}

/**
 * Claude is compacting the conversation: its spinner says so
 * ("✻ Compacting conversation… (1m 7s · ↓ 4.7k tokens)"). The PreCompact hook
 * is the fast path, but any later hook (a background agent's tool call) or a
 * reload drops its mark, and a compaction runs for minutes.
 */
export const compactingOnScreen = (screen: string): boolean =>
	/^Compacting conversation/.test(odinActivity(screen) ?? "");

/**
 * Claude stopped at a usage limit and goes on by itself when it resets ("Usage
 * limit reached · set to continue automatically at 3pm"). Only its own process
 * waits: closing the session, or typing into it, can cancel that.
 */
export const limitWaitOnScreen = (screen: string): boolean =>
	/set to continue automatically|continuing automatically|continues automatically when/i.test(
		footerOf(screen),
	);

export function odinScreenStatus(screen: string): PaneStatus | undefined {
	const footer = footerOf(screen);
	// Order matters: a permission dialog is drawn *over* the spinner, so it has
	// to win over the spinner, and the idle prompt's status line ("bypass
	// permissions on", "? for shortcuts") is painted under both of the others.
	// "Enter to confirm" is the folder-trust dialog, whose options carry no
	// numbers - missing it read a session waiting on "Yes, I trust this
	// folder" as Claude gone from the PTY, and the card as died mid-turn.
	// No "Do you want": dialogs draw "❯ 1." too, and Claude's prose asks it just above the box.
	if (/Enter to (?:select|confirm)|❯[ \t]*\d+\.[ \t]/i.test(footer))
		return "permission";
	if (SPINNER.test(footer)) return "working";
	// Claude is sitting at its prompt (not mid-turn, no dialog) - the turn ended
	// and nothing is asking for you. That's "review" (the board's Done column),
	// not idle and not "needs input".
	if (/bypass permissions|for shortcuts|shift\+tab to cycle/i.test(footer))
		return "review";
	return undefined;
}

/**
 * A row Claude draws under its input box for each background agent still
 * running: "◯ general-purpose  Searching the docs… 3m 9s · ↓ 143.6k tokens".
 * Its elapsed time and token count are what set it apart from the status line.
 */
const AGENT_ROW = /\d+[smh]\b.*·[ \t]*[↑↓][ \t]*[\d.,]+k?[ \t]*tokens/;

/**
 * Background agents are still running: Claude sits at its prompt with no
 * spinner, but lists them under the input box. Only rows below the box count,
 * so transcript text above it can't fake one.
 */
export function backgroundAgentsOnScreen(screen: string): boolean {
	const lines = screen.split(/\r\n|\n|\r/).filter((line) => line.trim());
	const rules = lines.flatMap((line, i) => (RULE.test(line) ? [i] : []));
	const boxBottom = rules[rules.length - 1];
	if (boxBottom === undefined || rules.length < 2) return false;
	return lines.slice(boxBottom + 1).some((line) => AGENT_ROW.test(line));
}

/**
 * Background commands are still running: Claude's status line counts them
 * ("bypass permissions on · 1 shell · ↓ to manage", or "4 background tasks"
 * once a monitor or an agent runs beside them). A turn that ended on a
 * CI watch sits at its prompt like this until the command reports back, and
 * the Stop hook keeps its card on Working (notify.sh); read as a finished
 * turn, the scan took it off Working two minutes in, and the chat showed
 * nothing while the session was still at work. Only rows below the box count.
 */
export function backgroundShellsOnScreen(screen: string): boolean {
	const lines = screen.split(/\r\n|\n|\r/).filter((line) => line.trim());
	const rules = lines.flatMap((line, i) => (RULE.test(line) ? [i] : []));
	const boxBottom = rules[rules.length - 1];
	if (boxBottom === undefined || rules.length < 2) return false;
	return lines
		.slice(boxBottom + 1)
		.some((line) => /·[ \t]*\d+ (?:shell|background task)s?\b/.test(line));
}

/**
 * What to actually write after reading a screen, given what the agent hooks
 * last said. Screen-reading is a repair tool, not an authority, and the idle
 * prompt is the read it's least sure about: it says the turn is over and
 * nothing more. A session that asked you a question in its final message and
 * one that finished the job clean draw the identical screen - Claude paints no
 * dialog for a question it asked in prose - and the only writer that can tell
 * them apart is the Stop hook that watched the turn end.
 *
 * So a "review" read never moves a card into Done and never moves one out. All
 * it does is unstick a card the hooks left on "working", which is the case
 * screen-reading exists for; that lands in Needs you, same as it did before
 * Done existed. A dialog and a spinner are unambiguous and still overrule
 * whatever the hooks said.
 *
 * Background agents or commands still running (`agentsOut`) mean the turn
 * isn't over either: the hooks' Working stands until they report back.
 *
 * Returns undefined to leave the status alone.
 */
export function odinScreenWrite(
	read: PaneStatus | undefined,
	current: PaneStatus | undefined,
	agentsOut = false,
): PaneStatus | undefined {
	if (read !== "review") return read;
	if (agentsOut) return undefined;
	return current === "working" ? "permission" : undefined;
}

/**
 * What the screen says about the turn, for code that writes a card's status. A
 * compaction spins like a turn, but Claude also runs one while it waits for
 * you: the card keeps the status it had.
 */
export const turnOnScreen = (screen: string): PaneStatus | undefined =>
	compactingOnScreen(screen) ? undefined : odinScreenStatus(screen);

/** How long the hooks must be quiet before the open session's screen may say Working. */
export const MISSED_START_MS = 10_000;

/**
 * The open session's screen shows Claude mid-turn while its card says
 * otherwise: the turn's Start hook never got here. A turn the phone started
 * on the remote host with this computer asleep is one - the chat view drew
 * it as idle, its queued replies hanging under a finished-looking answer,
 * until the board's scan got to it minutes later. `seenBefore` is the read
 * before this one: two must agree, and the hooks must have been quiet for
 * MISSED_START_MS, so the spinner's last frame after a Stop doesn't count.
 */
export function missedStart(
	read: PaneStatus | undefined,
	current: PaneStatus | undefined,
	seenBefore: boolean,
	hookQuietMs: number,
): boolean {
	return (
		read === "working" &&
		current !== "working" &&
		seenBefore &&
		hookQuietMs >= MISSED_START_MS
	);
}

/** Claude asks on screen while its card says Working: a question before its first turn sends no hook. */
export function missedQuestion(
	read: PaneStatus | undefined,
	current: PaneStatus | undefined,
	seenBefore: boolean,
	hookQuietMs: number,
): boolean {
	return (
		read === "permission" &&
		current === "working" &&
		seenBefore &&
		hookQuietMs >= MISSED_START_MS
	);
}

/**
 * Is Claude still the thing running in this PTY?
 *
 * A pane can be alive to the daemon and have no conversation in it: Ctrl+C out
 * of Claude (or /exit) and the shell it was launched from outlives it, sitting
 * at a prompt. The board used to read that as "session is open" and offer
 * Continue, which types the word "Continue" at zsh. What that session actually
 * needs is Resume - reopen the conversation with `claude --resume`.
 *
 * Claude's chrome is the tell: the spinner, a dialog, the status line, or the
 * rules around its input box. One of them is on screen in every state of the
 * TUI, and a bare shell draws none.
 */
export function agentOnScreen(screen: string): boolean {
	if (odinScreenStatus(screen) !== undefined) return true;
	if (SETUP.test(screen) || REMOTE_CONNECTING.test(screen)) return true;
	if (REMOTE_TMUX_BAR.test(screen)) return true;
	// The box on its own - Claude drawn, but caught between repaints of the
	// status line under it.
	const lines = screen.split(/\r\n|\n|\r/);
	return (
		lines.filter((line) => RULE.test(line)).length >= 2 ||
		lines.some((line) => BTW_EDGE.test(line))
	);
}

/**
 * What sits in Claude's input box: the rows between its two rules, without
 * the prompt mark. Undefined when no box is drawn.
 */
export function inputBoxText(screen: string): string | undefined {
	const lines = screen.split(/\r\n|\n|\r/);
	const bottom = lines.findLastIndex((line) => RULE.test(line));
	const top = lines.findLastIndex((line, at) => at < bottom && RULE.test(line));
	if (top < 0) return undefined;
	return lines
		.slice(top + 1, bottom)
		.join("\n")
		.replace(/^\s*❯\s?/, "")
		.trim();
}

/** Claude's first-run setup is on screen: what's typed there picks its options. */
export function claudeSetup(screen: string): boolean {
	return SETUP.test(screen);
}

/** Claude's own screen is drawn: its input box, or a state only Claude shows. */
export function claudeDrawn(screen: string): boolean {
	return (
		screen.split(/\r\n|\n|\r/).filter((line) => RULE.test(line)).length >= 2 ||
		odinScreenStatus(screen) !== undefined
	);
}

/**
 * Waits until Claude's own screen is drawn in a pane (`read` returns what it
 * shows), so text typed there reaches Claude. A host session's tmux bar is up
 * while its run script still sets up (clone, fetch, worktree), and a Continue
 * typed then went to git's username question. False when Claude never came up.
 */
export async function waitForClaudeDrawn(
	read: () => string,
	timeoutMs = 120_000,
	stepMs = 1000,
): Promise<boolean> {
	for (let waited = 0; ; waited += stepMs) {
		if (claudeDrawn(read())) return true;
		if (waited >= timeoutMs) return false;
		await new Promise((resolve) => setTimeout(resolve, stepMs));
	}
}

/**
 * What a remote session's pane says while it reaches the host - "Connecting to
 * i-0abc...", the expired AWS sign-in it waits on, or why it could not connect.
 * Undefined once Claude is drawn, or for a pane that never went remote.
 */
export function remoteConnectLine(screen: string): string | undefined {
	const lines = screen.split(/\r\n|\n|\r/);
	const at = lines.findLastIndex((line) => REMOTE_CONNECTING.test(line));
	if (at < 0) return undefined;
	// Only what came after the last connect line counts: Claude's screen from
	// before a dropped connection is still above it.
	if (claudeDrawn(lines.slice(at + 1).join("\n"))) return undefined;
	// The screen comes one row at a time, so a line wider than the pane goes on
	// in the rows below it: they are unindented, and the line has not ended yet.
	// A row the pane wrapped at a space ends with that space (the screen keeps
	// it on wrapped rows) or the next row starts with it.
	let text = lines[at].slice(6).trimStart();
	for (let next = at + 1; !/[.!?]\s*$/.test(text); next++) {
		const row = lines[next];
		if (!row || /^\s\s/.test(row) || REMOTE_CONNECTING.test(row)) break;
		text += row;
	}
	text = text.trimEnd();
	return text[0].toUpperCase() + text.slice(1);
}

/**
 * The connect line after an AWS sign-in that was not approved. The helper
 * then waits for Enter in the pane before it opens a new sign-in.
 */
export function awaitsAwsSignIn(connectLine: string | undefined): boolean {
	return !!connectLine?.startsWith("Still blocked: the AWS sign-in");
}

/**
 * The connect line once the helper gave up reconnecting (MAX_TRIES failed
 * tries in a row): it says why and waits for Enter (try again), F (start
 * Claude over on the host) or R (reboot the host).
 */
export function reconnectStopped(connectLine: string | undefined): boolean {
	return !!connectLine?.startsWith("Stopped reconnecting");
}

/**
 * The stopped-reconnecting line split for the chat view: "Stopped reconnecting
 * to <host> after 6 tries" as the headline, why on its own line below, minus
 * the "could not reconnect:" the headline already says, and the time the
 * helper tries again by itself.
 */
export function stoppedParts(line: string): {
	title: string;
	reason?: string;
	retryAt?: string;
} {
	const match = line.match(
		/^(Stopped reconnecting to .+? after \d+ tries)(?: \(trying again by itself at ([^)]+)\))?: (.+)$/,
	);
	if (!match) return { title: line };
	const reason = match[3].replace(/^could not (re)?connect:\s*/i, "");
	return {
		title: match[1],
		reason: reason[0].toUpperCase() + reason.slice(1),
		...(match[2] ? { retryAt: match[2] } : {}),
	};
}

/**
 * The connect line while a remote session waits on its first AWS sign-in: the
 * approval tab Odin opened is all there is to click, and it may never have
 * come up.
 */
export function blockedOnAwsSignIn(connectLine: string | undefined): boolean {
	return !!connectLine?.startsWith("Blocked: your AWS sign-in");
}

/**
 * A remote session's pane can't reach its host until the AWS sign-in is
 * approved again, at either step. The phone says so on the session's screen:
 * the approval tab opened on the computer, where nobody may be.
 */
export function awsSignInExpired(screen: string): boolean {
	const line = remoteConnectLine(screen);
	return blockedOnAwsSignIn(line) || awaitsAwsSignIn(line);
}

/**
 * Does Esc mean something *inside* Claude right now?
 *
 * Claude prints the affordance whenever it is - "Esc to go back" (or "Esc to
 * back", as /mcp's server panel says) under a menu
 * or a picker, "(esc)" on the reject option of a permission dialog. The
 * board's drawer swallows Esc to close itself, which in those states steals
 * the key from the menu the user is standing in and the pane disappears
 * instead of the menu.
 *
 * "esc to interrupt" is deliberately not matched: mid-turn the drawer closing
 * is the wanted behaviour, and an Esc into the PTY there cancels the turn.
 */
export function escIsHandledOnScreen(screen: string): boolean {
	return /esc(?:ape)? to (?:go back|back|cancel|exit|close|dismiss)|\(esc\)/i.test(
		footerOf(screen),
	);
}

/**
 * How many rows of text sit in Claude's input box: the rows between its last
 * pair of rules, less the "❯" prompt mark. 0 when there's no box on screen.
 */
export function inputBoxRows(screen: string): number {
	return inputBoxLines(screen).length;
}

/**
 * Nothing typed in Claude's input box. An empty box shows a placeholder -
 * `Try "edit <filepath> to..."` - which is not a draft. Read before typing a
 * command into a session nobody is looking at: under a half-written message
 * the command would send the message, with itself stuck on the end.
 */
export function inputBoxEmpty(screen: string): boolean {
	const rows = inputBoxLines(screen);
	return (
		rows.length === 0 || (rows.length === 1 && /^Try "/.test(rows[0] ?? ""))
	);
}

/** The non-empty rows of the input box, without the "❯" prompt mark. */
function inputBoxLines(screen: string): string[] {
	const lines = screen.split(/\r\n|\n|\r/);
	const rules = lines.flatMap((line, i) => (RULE.test(line) ? [i] : []));
	if (rules.length < 2) return [];
	return lines
		.slice((rules.at(-2) ?? 0) + 1, rules.at(-1))
		.map((line) => line.replace(/^\s*❯/, "").trim())
		.filter(Boolean);
}
