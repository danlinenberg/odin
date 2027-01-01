import { describe, expect, it } from "bun:test";
import stripAnsi from "strip-ansi";
import {
	agentOnScreen,
	awaitsAwsSignIn,
	awsSignInExpired,
	backgroundAgentsOnScreen,
	backgroundShellsOnScreen,
	blockedOnAwsSignIn,
	compactingOnScreen,
	escIsHandledOnScreen,
	inputBoxEmpty,
	inputBoxRows,
	limitWaitOnScreen,
	missedQuestion,
	missedStart,
	odinActivity,
	odinScreenStatus,
	odinScreenWrite,
	reconnectStopped,
	remoteConnectLine,
	spacesForCursorForward,
	stoppedParts,
	turnOnScreen,
	waitForClaudeDrawn,
} from "./odin-screen-status";

// The screens below are trimmed from real Claude Code sessions.
const IDLE_PROMPT = `
❯
Opus | odin | main | $1.88 | 88% free
⏵⏵ bypass permissions on (shift+tab to cycle) · ← 7 agents
`;
// Two releases of the same line. The hint at the end of it is not stable, so
// nothing may depend on which one a session happens to be running.
const MID_TURN = `
✻ Cogitating… (5m 0s · ↑ 12.1k tokens · esc to interrupt)
`;
const MID_TURN_NO_HINT = `
✳ Calculating… (11m 48s · ↓ 40.9k tokens · thought for 1s)
`;
const TURN_DONE = `
✻ Cooked for 1m 30s
`;
const PERMISSION = `
Do you want to allow this command?
❯ 1. Yes
  2. No
`;
const TIP = `
  ⎿ Tip: Paste images into Claude Code using control+v (not cmd+v!)
`;
const RULE = "─".repeat(80);
/** The input box, drawn between two rules, holding `draft`. */
const BOX = (draft = "") => `
${RULE}
❯ ${draft}
${RULE}
  Opus | dev | main | $2.26 | 85% free
  ⏵⏵ bypass permissions on (shift+tab to cycle) · ← 7 agents
`;
// One row per running background agent, painted *under* the status line.
const AGENTS = `
  ⏺ main
  ◯ general-purpose  Fetching Studio issue report pages   38s · ↓ 95.4k tokens
  ◯ general-purpose  Fetching final four Studio pages     42s · ↓ 98.6k tokens
  ◯ general-purpose  Fetch Studio report descriptions C   29s · ↓ 61.8k tokens
`;
// Ten lines of scrolled-past transcript - far enough above the chrome that
// whatever it says is none of the classifier's business.
const TRANSCRIPT = (text: string) =>
	`${text}\n${Array.from({ length: 10 }, (_, i) => `⏺ line ${i}`).join("\n")}\n`;

describe("odinScreenStatus", () => {
	it("calls a session sitting at its prompt Done, not Working", () => {
		expect(odinScreenStatus(IDLE_PROMPT)).toBe("review");
	});

	it("calls a session mid-turn Working", () => {
		expect(odinScreenStatus(MID_TURN)).toBe("working");
	});

	// The flap this guards: the spinner's trailing hint changes between Claude
	// versions, and a release that says "thought for 1s" instead of "esc to
	// interrupt" made every working session read as Needs you - so cards ran
	// Working → Needs you → Working for a whole turn as the agent hooks and the
	// 5s re-read corrected each other.
	it("calls a session mid-turn Working whatever the spinner hint says", () => {
		expect(odinScreenStatus(`${MID_TURN_NO_HINT}${IDLE_PROMPT}`)).toBe(
			"working",
		);
	});

	it("stops calling it Working once the turn is done", () => {
		expect(odinScreenStatus(`${TURN_DONE}${IDLE_PROMPT}`)).toBe("review");
	});

	it("calls a session on a dialog Needs you", () => {
		expect(odinScreenStatus(PERMISSION)).toBe("permission");
	});

	it("prefers the dialog over the spinner it is drawn on top of", () => {
		expect(odinScreenStatus(`${MID_TURN}${PERMISSION}`)).toBe("permission");
	});

	it("prefers the spinner over the status line under it", () => {
		expect(odinScreenStatus(`${MID_TURN}${IDLE_PROMPT}`)).toBe("working");
	});

	it("says nothing about a screen it doesn't recognise", () => {
		expect(odinScreenStatus("$ vim notes.md\n~\n~\n")).toBeUndefined();
	});

	// Only the chrome at the bottom of the screen knows what the agent is doing.
	// Scrolled-past transcript that quotes the classifier's own patterns used to
	// outvote it on every other 5s re-read.
	it("ignores a transcript that talks about the spinner", () => {
		const screen = `${TRANSCRIPT("the classifier keys on esc to interrupt")}${IDLE_PROMPT}`;
		expect(odinScreenStatus(screen)).toBe("review");
	});

	it("ignores a transcript that quotes a permission dialog", () => {
		const screen = `${TRANSCRIPT("DLG=/Enter to select|Do you want|❯\\s*\\d+\\.\\s/")}${MID_TURN}${IDLE_PROMPT}`;
		expect(odinScreenStatus(screen)).toBe("working");
	});

	it("reads an answer that ends in a question as the idle prompt", () => {
		const screen = `  I did not change anything. Do you want me to turn it on for tonight?\n${TURN_DONE}${BOX()}`;
		expect(odinScreenStatus(screen)).toBe("review");
	});

	it("does not read a truncated transcript line as a spinner", () => {
		const screen = `grep -n "ODINDBG…\n(that line was cut off)\n${IDLE_PROMPT}`;
		expect(odinScreenStatus(screen)).toBe("review");
	});

	it("splits raw PTY history on bare carriage returns", () => {
		const screen = `x = "Do you want"\r${"⏺ noise\r".repeat(10)}${MID_TURN.trim()}\r`;
		expect(odinScreenStatus(screen)).toBe("working");
	});

	// Everything below is about how far the chrome reaches. The rows under the
	// status line grow with the fleet, so a window measured from the bottom of
	// the screen loses the spinner off its top edge exactly when the session is
	// busiest - which is the flip Working → Needs you → Working, all turn.
	describe("with rows below the input box", () => {
		it("finds the spinner past a fleet of running agents", () => {
			expect(
				odinScreenStatus(`${MID_TURN_NO_HINT}${TIP}${BOX()}${AGENTS}`),
			).toBe("working");
		});

		it("finds a dialog past a fleet of running agents", () => {
			expect(odinScreenStatus(`${PERMISSION}${BOX()}${AGENTS}`)).toBe(
				"permission",
			);
		});

		it("still says Done when that session is at its prompt", () => {
			expect(odinScreenStatus(`${TURN_DONE}${BOX()}${AGENTS}`)).toBe("review");
		});

		it("finds the spinner past a long draft in the box", () => {
			const draft = Array.from({ length: 8 }, (_, i) => `line ${i}`).join("\n");
			expect(odinScreenStatus(`${MID_TURN}${BOX(draft)}${AGENTS}`)).toBe(
				"working",
			);
		});

		it("keeps the transcript out of it", () => {
			const screen = `${TRANSCRIPT("esc to interrupt")}${TURN_DONE}${BOX()}${AGENTS}`;
			expect(odinScreenStatus(screen)).toBe("review");
		});
	});
});

// The bug this guards: the idle prompt read as "the turn is over" got written
// straight to the pane, so every session that had been sitting at its prompt
// for 20s was stamped Done - including the ones whose last message asked Dan a
// question. Done filled up and Needs you emptied out.
describe("missedQuestion", () => {
	it("marks a working session Needs you once two reads show the question", () => {
		expect(missedQuestion("permission", "working", true, 60_000)).toBe(true);
		expect(missedQuestion("permission", "working", false, 60_000)).toBe(false);
	});

	it("leaves a live turn, and a card that already says so, alone", () => {
		expect(missedQuestion("permission", "working", true, 2_000)).toBe(false);
		expect(missedQuestion("working", "working", true, 60_000)).toBe(false);
		expect(missedQuestion("permission", "review", true, 60_000)).toBe(false);
	});
});

// A turn the phone started on the remote host while the Mac slept: its Start
// hook never reached the Mac, so the open chat view drew a working Claude idle.
describe("missedStart", () => {
	it("marks an open session Working once two reads show the spinner", () => {
		expect(missedStart("working", "review", true, 60_000)).toBe(true);
		expect(missedStart("working", undefined, true, 60_000)).toBe(true);
	});

	it("waits for a second read to agree", () => {
		expect(missedStart("working", "review", false, 60_000)).toBe(false);
	});

	it("leaves a turn the hooks just ended alone", () => {
		expect(missedStart("working", "review", true, 2_000)).toBe(false);
	});

	it("has nothing to do for a card already Working, or a screen at its prompt", () => {
		expect(missedStart("working", "working", true, 60_000)).toBe(false);
		expect(missedStart("review", "review", true, 60_000)).toBe(false);
		expect(missedStart(undefined, "review", true, 60_000)).toBe(false);
	});
});

describe("odinScreenWrite", () => {
	it("never promotes a card into Done off a screen read", () => {
		expect(odinScreenWrite("review", "permission")).toBeUndefined();
		expect(odinScreenWrite("review", "failed")).toBeUndefined();
		expect(odinScreenWrite("review", "idle")).toBeUndefined();
	});

	it("never demotes a card out of Done off a screen read", () => {
		expect(odinScreenWrite("review", "review")).toBeUndefined();
	});

	// The one job left: a hook that never arrived leaves a card "working" for
	// hours on a session that has been at its prompt the whole time.
	it("unsticks a stale working card into Needs you", () => {
		expect(odinScreenWrite("review", "working")).toBe("permission");
	});

	it("still lets an unambiguous screen overrule the hooks", () => {
		expect(odinScreenWrite("permission", "review")).toBe("permission");
		expect(odinScreenWrite("working", "review")).toBe("working");
		expect(odinScreenWrite("permission", "working")).toBe("permission");
	});

	it("says nothing about a screen the classifier didn't recognise", () => {
		expect(odinScreenWrite(undefined, "working")).toBeUndefined();
	});

	it("keeps a working card Working while background agents run", () => {
		expect(odinScreenWrite("review", "working", true)).toBeUndefined();
		expect(odinScreenWrite("permission", "working", true)).toBe("permission");
	});
});

// At its prompt with no spinner, but agents still out under the input box.
const AGENTS_OUT = [
	"⏺ Three research agents are running. I'll write it up when they're back.",
	"─".repeat(60),
	"❯ ",
	"─".repeat(60),
	"  ⏵⏵ bypass permissions on (shift+tab to cycle) · /tasks to see subagents",
	"  ● main",
	"  ◯ general-purpose  Searching the docs… 3m 9s · ↓ 143.6k tokens",
].join("\n");

describe("backgroundAgentsOnScreen", () => {
	it("sees an agent row under the input box", () => {
		expect(odinScreenStatus(AGENTS_OUT)).toBe("review");
		expect(backgroundAgentsOnScreen(AGENTS_OUT)).toBe(true);
	});

	it("ignores the same text above the box, and a screen with no agents", () => {
		const above = [
			"  ◯ general-purpose  Searching… 3m 9s · ↓ 143.6k tokens",
			"─".repeat(60),
			"❯ ",
			"─".repeat(60),
			"  ⏵⏵ bypass permissions on (shift+tab to cycle)",
		].join("\n");
		expect(backgroundAgentsOnScreen(above)).toBe(false);
		expect(backgroundAgentsOnScreen("? for shortcuts")).toBe(false);
	});
});

// A turn that ended on a CI watch: at its prompt, one background command out.
// Trimmed from a real remote session's screen.
const SHELL_OUT = [
	"✻ Cooked for 12m 17s · done 11:18 PM · 1 shell still running",
	"─".repeat(60),
	"❯ ",
	"─".repeat(60),
	"  ⏵⏵ bypass permissions on · 1 shell · ↓ to manage",
].join("\n");

describe("backgroundShellsOnScreen", () => {
	it("sees the status line's shell count, so the scan leaves Working alone", () => {
		expect(odinScreenStatus(SHELL_OUT)).toBe("review");
		expect(backgroundShellsOnScreen(SHELL_OUT)).toBe(true);
		expect(
			odinScreenWrite("review", "working", backgroundShellsOnScreen(SHELL_OUT)),
		).toBeUndefined();
	});

	it("sees the count when Claude words it as background tasks", () => {
		const tasks = SHELL_OUT.replace(
			"· 1 shell · ↓ to manage",
			"· 4 background tasks · ⧉ Some artifact…",
		);
		expect(backgroundShellsOnScreen(tasks)).toBe(true);
	});

	it("ignores the count above the box, and a prompt with no shells", () => {
		const done = SHELL_OUT.replace(" · 1 shell · ↓ to manage", "");
		expect(backgroundShellsOnScreen(done)).toBe(false);
		expect(backgroundShellsOnScreen("· 2 shells · ↓ to manage")).toBe(false);
	});
});

// The bug this guards: Ctrl+C out of Claude and the PTY lives on as a shell
// prompt. The board read "PTY alive" as "session is open" and offered
// Continue, which typed the word Continue at zsh. That session's move is
// Resume, and Resume is what the card has to show.
describe("agentOnScreen", () => {
	// Trimmed from the real screen of a session that was Ctrl+C'd out of.
	const SHELL = `
Now using node v23.8.0 (npm v10.9.2)
^C
Powerlevel10k configuration file (~/.p10k.zsh) was not sourced.
  p10k configure
dan@MacBook-Pro-5 ~/dev/acme  main +
`;

	it("sees Claude at its prompt", () => {
		expect(agentOnScreen(`${TURN_DONE}${BOX()}${AGENTS}`)).toBe(true);
	});

	it("sees Claude mid-turn", () => {
		expect(agentOnScreen(MID_TURN)).toBe(true);
	});

	it("sees Claude on a dialog", () => {
		expect(agentOnScreen(PERMISSION)).toBe(true);
	});

	// The status line is the part of the chrome a repaint can blink away; the
	// box around the input is still there.
	it("sees Claude from its input box alone", () => {
		expect(agentOnScreen(`${RULE}\n❯\n${RULE}\n`)).toBe(true);
	});

	// Trimmed from a real /btw screen: the panel replaces the box and the
	// status line, so nothing else on it says Claude.
	it("sees Claude behind the /btw panel", () => {
		const panel = (body: string) =>
			`${"▔".repeat(120)}\n    /btw what is 2+2?\n${body}\n    Esc to close\n`;
		expect(agentOnScreen(panel("      ✽ Answering…"))).toBe(true);
		expect(agentOnScreen(panel("      Four."))).toBe(true);
	});

	// Trimmed from a fresh Windows VM's first session: no box, no status line.
	it("sees Claude on its first-run setup", () => {
		const THEME = `
Welcome to Claude Code v2.1.295
 Let's get started.
 Choose the text style that looks best with your terminal
 To change this later, run /theme
     Auto (match terminal)
 ❯ Dark mode
     Light mode
`;
		expect(agentOnScreen(THEME)).toBe(true);
		expect(
			agentOnScreen(
				" WARNING: Claude Code running in Bypass Permissions mode\n",
			),
		).toBe(true);
	});

	it("does not see Claude in the shell it left behind", () => {
		expect(agentOnScreen(SHELL)).toBe(false);
	});

	it("does not see Claude in some other program", () => {
		expect(agentOnScreen("$ vim notes.md\n~\n~\n")).toBe(false);
	});
});

describe("escIsHandledOnScreen", () => {
	// /plugin, /agents, /config and friends: a full-screen picker with its own
	// key legend, and no input box on screen at all.
	const PICKER = `
  ponytail Plugin · ponytail · ✔ enabled
  superpowers Plugin · claude-plugins-official · ✔ enabled
↓ more below

Type to search · Space to toggle · f to favorite · Enter to view · Esc to go back
`;

	it("sees the menu's own Esc", () => {
		expect(escIsHandledOnScreen(PICKER)).toBe(true);
	});

	it("sees /mcp's terser Esc to back", () => {
		expect(
			escIsHandledOnScreen(
				"  5. Disable\n\n  ↑/↓ to navigate · Enter to select · Esc to back\n",
			),
		).toBe(true);
	});

	it("sees a permission dialog's reject option", () => {
		expect(
			escIsHandledOnScreen(
				"❯ 1. Yes\n  2. No, and tell Claude what to do differently (esc)\n",
			),
		).toBe(true);
	});

	// Mid-turn the drawer closing is what's wanted - an Esc into the PTY there
	// cancels the turn.
	it("leaves the drawer to close mid-turn", () => {
		expect(escIsHandledOnScreen(MID_TURN)).toBe(false);
	});

	it("leaves the drawer to close at the prompt", () => {
		expect(escIsHandledOnScreen(IDLE_PROMPT)).toBe(false);
	});

	// Transcript is not chrome: the window is anchored at the input box, so a
	// session that merely *talked* about a menu keeps its Esc.
	it("ignores a menu Claude only printed about", () => {
		const scrolledAway = Array.from(
			{ length: 12 },
			(_, i) => `later output ${i}`,
		).join("\n");
		expect(
			escIsHandledOnScreen(
				`I added "Esc to go back" to the footer.\n${scrolledAway}\n${RULE}\n❯\n${RULE}\n⏵⏵ bypass permissions on\n`,
			),
		).toBe(false);
	});
});

describe("remote session connecting", () => {
	it("keeps Claude in the PTY while the pane reaches the host", () => {
		expect(agentOnScreen("\nOdin: connecting to i-0abc123...\n")).toBe(true);
	});

	it("shows the latest connect line in the chat view until Claude is drawn", () => {
		const connecting = "\nOdin: connecting to i-0abc123...\n";
		expect(remoteConnectLine(connecting)).toBe("Connecting to i-0abc123...");
		expect(
			remoteConnectLine(
				`${connecting}\nOdin: AWS sign-in approved - connecting...\n`,
			),
		).toBe("AWS sign-in approved - connecting...");
		const rule = "─".repeat(40);
		expect(
			remoteConnectLine(`${connecting}${rule}\n❯\n${rule}\n`),
		).toBeUndefined();
		expect(remoteConnectLine("$ ls\n")).toBeUndefined();
	});

	it("reads a connect line the pane wrapped onto the next row", () => {
		const wrapped =
			"Odin: Still blocked: the AWS sign-in was not approved, so this session is not co\nnnected.\n  It timed out or was cancelled.\n";
		expect(remoteConnectLine(wrapped)).toBe(
			"Still blocked: the AWS sign-in was not approved, so this session is not connected.",
		);
	});

	it("reads a connect line the pane wrapped at a space", () => {
		const wrapped =
			"Odin: Stopped reconnecting to i-0abc123 after 6 tries: the host closed\n the connection before the login finished.\n";
		expect(remoteConnectLine(wrapped)).toBe(
			"Stopped reconnecting to i-0abc123 after 6 tries: the host closed the connection before the login finished.",
		);
	});

	it("keeps the space at the end of a row the pane wrapped at a space", () => {
		const wrapped =
			"Odin: could not reconnect: logging in to i-0abc123 timed out - trying \nagain in 63s (press R to reboot i-0abc123)\n";
		expect(remoteConnectLine(wrapped)).toBe(
			"Could not reconnect: logging in to i-0abc123 timed out - trying again in 63s (press R to reboot i-0abc123)",
		);
	});

	it("still reads a pane that has retried until its first line scrolled away as connecting", () => {
		const retry =
			"Odin: could not reconnect: Timed out while waiting for handshake - trying again in 10s\n\n";
		expect(remoteConnectLine(retry.repeat(8))).toBe(
			"Could not reconnect: Timed out while waiting for handshake - trying again in 10s",
		);
	});

	it("reads the stopped state the helper ends in after its tries, not the last reconnecting line", () => {
		const screen = [
			"Odin: connection lost - reconnecting to i-0abc123...",
			"",
			"Odin: could not attach: exit 1 - trying again in 5s",
			"",
			"Odin: Stopped reconnecting to i-0abc123 after 6 tries: could not attach: exit 1.",
			"  Press Enter to try again, F to start the session over on the host (it resumes this conversation), or R to reboot the host.",
			"",
		].join("\n");
		const line = remoteConnectLine(screen);
		expect(line).toBe(
			"Stopped reconnecting to i-0abc123 after 6 tries: could not attach: exit 1.",
		);
		expect(reconnectStopped(line)).toBe(true);
		expect(
			reconnectStopped("Connection lost - reconnecting to i-0abc123..."),
		).toBe(false);
	});

	it("reads a dropped connection under Claude's old screen as connecting", () => {
		const rule = "─".repeat(40);
		expect(
			remoteConnectLine(
				`${rule}\n❯\n${rule}\n\nOdin: connection lost - reconnecting to i-0abc123...\n`,
			),
		).toBe("Connection lost - reconnecting to i-0abc123...");
	});

	it("reads a failed connect as Could not connect, which turns the board's host icon red", () => {
		expect(
			remoteConnectLine(
				"\nOdin: connecting to i-0abc123...\n\nOdin: could not connect: TargetNotConnected\n",
			),
		).toBe("Could not connect: TargetNotConnected");
	});
});

describe("remote tmux bar", () => {
	it("counts a remote session still starting in tmux as present", () => {
		const bar =
			'[odin-95790:bash*                "ip-10-1-57-86" 07:41 21-Oct-26';
		expect(agentOnScreen(`\n\n${bar}\n`)).toBe(true);
		expect(agentOnScreen("$ ls\n")).toBe(false);
	});
});

describe("folder-trust dialog", () => {
	// As Claude draws it at launch in an untrusted folder: one rule, no numbers.
	const TRUST = `${"─".repeat(60)}\n Accessing workspace:\n\n /Users/dan/dev/x\n\n Quick safety check: Is this a project you created or one you trust?\n\n Claude Code'll be able to read, edit, and execute files here.\n\n Security guide\n\n ❯ No, exit\n   Yes, I trust this folder\n\n Enter to confirm · Esc to cancel\n`;
	it("reads as needing you, with Claude still in the PTY", () => {
		expect(odinScreenStatus(TRUST)).toBe("permission");
		expect(agentOnScreen(TRUST)).toBe(true);
	});
});

describe("spacesForCursorForward", () => {
	it("reads an idle prompt Claude drew with cursor-forward instead of spaces", () => {
		const raw =
			"\x1b[2C\x1b[38;2;255;107;128m⏵⏵\x1b[1Cbypass\x1b[1Cpermissions\x1b[1Con\x1b[0m (shift+tab\x1b[1Cto\x1b[1Ccycle)";
		expect(odinScreenStatus(stripAnsi(raw))).toBeUndefined();
		expect(odinScreenStatus(stripAnsi(spacesForCursorForward(raw)))).toBe(
			"review",
		);
	});
});

describe("odinActivity", () => {
	const box = "─".repeat(40);
	it("reads the spinner's verb and elapsed time", () => {
		const screen = `⏺ Bash(bun test)\n  ⎿ 14 pass\n\n✻ Cogitating… (5m 0s · ↑ 12.1k tokens · esc to interrupt)\n${box}\n> \n${box}`;
		expect(odinActivity(screen)).toBe("Cogitating… 5m 0s");
	});
	it("is undefined when the turn is over", () => {
		const screen = `✻ Cooked for 1m 30s\n${box}\n> \n${box}`;
		expect(odinActivity(screen)).toBeUndefined();
	});
});

describe("compactingOnScreen", () => {
	const box = "─".repeat(40);
	it("sees a compaction in the spinner", () => {
		const screen = `⏺ Done.\n\n✽ Compacting conversation… (1m 7s · ↓ 4.7k tokens)\n  ⎿  Compacting at auto window (400k tokens) · /autocompact to configure\n● full  $0.00  9m 48s\n${box}\n❯ Press up to edit queued messages\n${box}`;
		expect(compactingOnScreen(screen)).toBe(true);
	});
	it("is false for any other turn, and for the words in the transcript", () => {
		const screen = `⏺ Compacting conversation… (it said)\n${"\nline".repeat(12)}\n✻ Cogitating… (5m 0s · ↑ 12.1k tokens)\n${box}\n> \n${box}`;
		expect(compactingOnScreen(screen)).toBe(false);
	});
});

describe("limitWaitOnScreen", () => {
	const box = "─".repeat(40);
	const at = (line: string) =>
		`${line}\n${box}\n❯ \n${box}\n⏵⏵ bypass permissions on (shift+tab to cycle)`;
	it("sees Claude waiting to continue when the limit resets", () => {
		for (const line of [
			"Usage limit reached · set to continue automatically at 3pm",
			"Usage limit reached again · set to continue automatically at 3pm",
			"Continuing automatically at 3pm",
			"Goal paused · usage limit reached · continues automatically when it resets",
		])
			expect(limitWaitOnScreen(at(line))).toBe(true);
	});
	it("is false at a limit with no wait, and once it is cancelled", () => {
		for (const line of [
			"You've hit your weekly limit · resets Oct 21, 9am",
			"Automatic continue cancelled. Your session will wait for you instead; /rate-limit-options can arm it again.",
		])
			expect(limitWaitOnScreen(at(line))).toBe(false);
	});
	it("is false for the words far up in the transcript", () => {
		expect(
			limitWaitOnScreen(
				at(`set to continue automatically at 3pm${"\nline".repeat(12)}`),
			),
		).toBe(false);
	});
});

describe("inputBoxEmpty", () => {
	it("an empty box", () => {
		expect(inputBoxEmpty(BOX())).toBe(true);
		expect(inputBoxRows(BOX())).toBe(0);
	});

	it("the placeholder Claude draws in an empty box is not a draft", () => {
		const screen = BOX('Try "edit <filepath> to..."');
		expect(inputBoxEmpty(screen)).toBe(true);
		expect(inputBoxRows(screen)).toBe(1);
	});

	it("a half-written message is", () => {
		expect(inputBoxEmpty(BOX("fix the failing test"))).toBe(false);
		expect(inputBoxEmpty(BOX("Try the other branch"))).toBe(false);
		expect(inputBoxEmpty(BOX("first row\nsecond row"))).toBe(false);
	});

	it("no box on screen reads as nothing typed", () => {
		expect(inputBoxEmpty(IDLE_PROMPT)).toBe(true);
	});
});

describe("awaitsAwsSignIn", () => {
	it("is the line after a sign-in that was not approved", () => {
		const screen =
			"\nOdin: Blocked: your AWS sign-in expired, so this session can't reach i-0abc.\n" +
			"\nOdin: Still blocked: the AWS sign-in was not approved, so this session is not connected.\n" +
			"  It timed out or was cancelled.\n  1. Press Enter for a new sign-in link.\n";
		expect(awaitsAwsSignIn(remoteConnectLine(screen))).toBe(true);
	});

	it("is not a plain connect line, or no line", () => {
		expect(
			awaitsAwsSignIn(remoteConnectLine("\nOdin: connecting to i-0abc...\n")),
		).toBe(false);
		expect(awaitsAwsSignIn(undefined)).toBe(false);
	});
});

describe("awsSignInExpired", () => {
	it("is either AWS sign-in step, and not a plain connect line", () => {
		expect(
			awsSignInExpired(
				"\nOdin: Blocked: your AWS sign-in expired, so this session can't reach i-0abc.\n",
			),
		).toBe(true);
		expect(
			awsSignInExpired(
				"\nOdin: Still blocked: the AWS sign-in was not approved, so this session is not connected.\n",
			),
		).toBe(true);
		expect(awsSignInExpired("\nOdin: connecting to i-0abc...\n")).toBe(false);
		expect(awsSignInExpired("")).toBe(false);
	});
});

describe("blockedOnAwsSignIn", () => {
	it("is the line a new session shows while its AWS sign-in is expired", () => {
		const screen =
			"\nOdin: Blocked: your AWS sign-in expired, so this session can't reach i-0abc.\n" +
			"  To fix it:\n  1. Approve the AWS sign-in in the browser tab Odin just opened.\n";
		expect(blockedOnAwsSignIn(remoteConnectLine(screen))).toBe(true);
		expect(awaitsAwsSignIn(remoteConnectLine(screen))).toBe(false);
	});

	it("is not the line after a sign-in that was not approved, or no line", () => {
		const screen =
			"\nOdin: Still blocked: the AWS sign-in was not approved, so this session is not connected.\n";
		expect(blockedOnAwsSignIn(remoteConnectLine(screen))).toBe(false);
		expect(blockedOnAwsSignIn(undefined)).toBe(false);
	});
});

describe("stoppedParts", () => {
	it("splits the stopped line into what happened and why", () => {
		expect(
			stoppedParts(
				"Stopped reconnecting to i-0abc123 after 6 tries: could not reconnect: logging in to i-0abc123 timed out.",
			),
		).toEqual({
			title: "Stopped reconnecting to i-0abc123 after 6 tries",
			reason: "Logging in to i-0abc123 timed out.",
		});
	});

	it("keeps a line it does not know whole", () => {
		expect(
			stoppedParts(
				"Stopped reconnecting to i-0abc123 after 7 tries (trying again by itself at 14:35): could not reconnect: logging in to i-0abc123 timed out.",
			),
		).toEqual({
			title: "Stopped reconnecting to i-0abc123 after 7 tries",
			reason: "Logging in to i-0abc123 timed out.",
			retryAt: "14:35",
		});
		expect(stoppedParts("Stopped reconnecting")).toEqual({
			title: "Stopped reconnecting",
		});
	});
});

describe("waitForClaudeDrawn", () => {
	// A host pane while its run script still sets up: the tmux bar is drawn
	// (so agentOnScreen says yes), but git, not Claude, is reading the keys.
	const SETTING_UP =
		"Username for 'https://github.com/acme/app.git': \n[odin-abc12345:bash* \"host\" 10:00 24-Nov-26";

	it("does not count the tmux bar over the run script's setup as Claude", async () => {
		expect(agentOnScreen(SETTING_UP)).toBe(true);
		expect(await waitForClaudeDrawn(() => SETTING_UP, 30, 10)).toBe(false);
	});

	it("waits for Claude's own screen before saying yes", async () => {
		let reads = 0;
		const read = () => (++reads < 3 ? SETTING_UP : IDLE_PROMPT);
		expect(await waitForClaudeDrawn(read, 1000, 5)).toBe(true);
		expect(reads).toBe(3);
	});
});

describe("turnOnScreen", () => {
	it("says nothing while Claude compacts, and reads any other screen as is", () => {
		expect(
			turnOnScreen("✽ Compacting conversation… (37s · ↓ 4.7k tokens)"),
		).toBeUndefined();
		expect(turnOnScreen("✻ Cogitating… (5m 0s · ↑ 12.1k tokens)")).toBe(
			"working",
		);
		expect(turnOnScreen("bypass permissions on")).toBe("review");
	});
});
