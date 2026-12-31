import { expect, test } from "bun:test";
import { useClaudeCommand } from "renderer/stores/claude-command";
import { useTabsStore } from "renderer/stores/tabs/store";
import type { Pane } from "renderer/stores/tabs/types";
import { DEFAULT_PROFILE_ID } from "shared/odin-profile";
import {
	awayProfile,
	crowCli,
	crowScreenRepair,
	retriedAdd,
	startedTwin,
	tellParent,
	tellSession,
} from "./useCrow";

test("crowCli: the raven runs on the picked model, Opus by default", () => {
	useClaudeCommand.setState({ commands: [], active: "" });
	expect(useClaudeCommand.getInitialState().crowModel).toBe("opus");
	expect(crowCli()).toStartWith(
		"claude --dangerously-skip-permissions --model opus --disallowedTools ",
	);
	useClaudeCommand.setState({ crowModel: "haiku" });
	expect(crowCli()).toStartWith(
		"claude --dangerously-skip-permissions --model haiku --disallowedTools ",
	);
	// Only a known alias reaches the shell; anything else is Opus again.
	useClaudeCommand.setState({ crowModel: "haiku; rm -rf ~" });
	expect(crowCli()).toStartWith(
		"claude --dangerously-skip-permissions --model opus --disallowedTools ",
	);
	useClaudeCommand.setState({ crowModel: "opus" });
});

test("crowScreenRepair: a quiet Working on Huginn is fixed from his screen", () => {
	const box = "─".repeat(60);
	// Spinner up: still mid-turn, leave it.
	expect(
		crowScreenRepair(
			`✻ Cogitating… (5m 0s · esc to interrupt)\n${box}\n> \n${box}`,
		),
	).toBeUndefined();
	// Back at his prompt with no Stop hook (Esc, Ctrl+C): out of Working.
	expect(
		crowScreenRepair(
			`✻ Cooked for 1m 30s\n${box}\n❯ \n${box}\n  ⏵⏵ bypass permissions on (shift+tab to cycle)\n`,
		),
	).toBe("review");
	// Claude gone, a bare shell left after a restart: idle.
	expect(crowScreenRepair("dan@mac ~/dev % ")).toBe("idle");
	expect(crowScreenRepair("")).toBe("idle");
});

test("awayProfile: a session of another profile than the one on screen keeps its own", () => {
	const pane = (id: string, odinProfile?: string) =>
		({ id, tabId: "t", type: "chat", name: id, odinProfile }) as Pane;
	useTabsStore.setState({
		tabs: [],
		panes: { work: pane("work", "work"), old: pane("old") },
	});
	// The window is on the private profile: what the work session adds is work's.
	expect(awayProfile("work", "private")).toBe("work");
	expect(awayProfile("work", "work")).toBeUndefined();
	// A session from before profiles is the default profile's.
	expect(awayProfile("old", DEFAULT_PROFILE_ID)).toBeUndefined();
	expect(awayProfile("old", "work")).toBe(DEFAULT_PROFILE_ID);
	// Nobody asked, or a pane that is gone: the profile on screen, as before.
	expect(awayProfile(undefined, "work")).toBeUndefined();
	expect(awayProfile("gone", "work")).toBeUndefined();
	useTabsStore.setState({ panes: {} });
});

test("retriedAdd: the same add again within half an hour is the task it made", () => {
	const now = 1_000_000_000;
	const task = {
		id: "a",
		title: "Fix the export",
		notes: "Empty reports lose their header",
		priority: 2,
		createdAt: now - 5 * 60_000,
	};
	const text = "Fix the export\nEmpty reports lose their header";
	expect(retriedAdd([task], text, now)?.id).toBe("a");
	// Other notes, an old task or a schedule: a new add.
	expect(retriedAdd([task], "Fix the export\nOther", now)).toBeUndefined();
	expect(retriedAdd([task], text, now + 60 * 60_000)).toBeUndefined();
	expect(
		retriedAdd([{ ...task, cron: "0 9 * * *" }], text, now),
	).toBeUndefined();
});

test("startedTwin: work already started under the same opening words is found, done or not", () => {
	const now = 2_000_000_000_000;
	const task = {
		id: "a",
		title: "Green Invoice backfill: list every charge that took VAT",
		notes: "",
		priority: 2,
		createdAt: now - 4 * 24 * 60 * 60_000,
		paneId: "pane-1",
	};
	const text =
		"Green Invoice backfill for Nir (item 1)\nIssue the missing documents";
	expect(startedTwin([task], text, now)?.id).toBe("a");
	// Never started, a month old, a schedule, or other opening words: new work.
	expect(
		startedTwin([{ ...task, paneId: undefined }], text, now),
	).toBeUndefined();
	expect(
		startedTwin([task], text, now + 30 * 24 * 60 * 60_000),
	).toBeUndefined();
	expect(startedTwin([{ ...task, cron: "@daily" }], text, now)).toBeUndefined();
	expect(
		startedTwin([task], "Green Invoice refunds report", now),
	).toBeUndefined();
	// Under three words: nothing to match on.
	expect(startedTwin([task], "Green Invoice", now)).toBeUndefined();
});

test("tellParent: a child's message goes to its group's parent, now", () => {
	const group = (leader?: boolean) => ({ name: "G", color: "blue", leader });
	const panes = {
		lead: { id: "lead", name: "Lead", odinGroup: group(true) },
		kid: { id: "kid", name: "Kid", odinGroup: group() },
		solo: { id: "solo", name: "Solo" },
	} as unknown as Record<string, Pane>;
	const sent: string[][] = [];
	const send = (from: string, to: string, text: string) => {
		sent.push([from, to, text]);
		return true;
	};
	expect(tellParent({ from: "kid", text: " hi " }, panes, send)).toContain(
		'Sent to the parent "Lead"',
	);
	expect(sent).toEqual([["kid", "lead", "hi"]]);
	expect(tellParent({ from: "kid", text: " " }, panes, send)).toStartWith(
		"Need text",
	);
	expect(tellParent({ from: "solo", text: "x" }, panes, send)).toContain(
		"no parent",
	);
	expect(tellParent({ from: "lead", text: "x" }, panes, send)).toContain(
		"no parent",
	);
	const parked = { ...panes, lead: { ...panes.lead, odinParked: true } };
	expect(
		tellParent({ from: "kid", text: "x" }, parked as typeof panes, send),
	).toContain("parked in Idle");
	expect(tellParent({ from: "kid", text: "x" }, panes, () => false)).toContain(
		"board isn't open",
	);
	expect(sent).toHaveLength(1);
});

test("tellSession: a message goes to the one session it names, on this profile", () => {
	const pane = (id: string, odinTaskTitle?: string, more = {}) => ({
		id,
		name: id,
		odinTaskTitle,
		...more,
	});
	const panes = Object.fromEntries(
		[
			pane("me", "Export report"),
			pane("bill", "Billing"),
			pane("bill2", "Billing retries"),
			pane("idle", "Docs", { odinParked: true }),
			pane("wait", "Release", { odinQueued: { reason: "2 are running" } }),
			pane("away", "Garden", { odinProfile: "private" }),
			pane("done", "Old import", { completed: true }),
			pane("shell"),
		].map((each) => [each.id, each]),
	) as unknown as Record<string, Pane>;
	const sent: string[][] = [];
	const tell = (to: string, from = "me", text = " which env? ") =>
		tellSession({ from, to, text }, panes, DEFAULT_PROFILE_ID, (...args) => {
			sent.push(args);
			return true;
		});
	expect(tell("bill2")).toContain('Sent to the session "Billing retries"');
	// The whole title wins over one that only contains it.
	expect(tell("billing")).toContain('Sent to the session "Billing"');
	expect(tell("retries")).toContain('Sent to the session "Billing retries"');
	expect(sent).toEqual([
		["me", "bill2", "which env?"],
		["me", "bill", "which env?"],
		["me", "bill2", "which env?"],
	]);
	const several = tell("bil");
	expect(several).toContain("2 other sessions match");
	expect(several).toContain("bill2 Billing retries");
	expect(several).not.toContain("Docs");
	for (const nobody of ["nope", "Export report", "Garden", "Old import"])
		expect(tell(nobody)).toContain("no other sessions match");
	expect(tell("Docs")).toContain("parked in Idle");
	expect(tell("Release")).toContain("2 are running");
	expect(tell("bill", "away")).toContain("not on the board");
	expect(tell("bill", "gone")).toStartWith("Need from");
	expect(tell("")).toStartWith("Need to");
	expect(tell("bill", "me", " ")).toStartWith("Need text");
	expect(sent).toHaveLength(3);
});

test("tellSession: two sessions answering each other stop by themselves", () => {
	const panes = {
		a: { id: "a", name: "a", odinTaskTitle: "Ping" },
		b: { id: "b", name: "b", odinTaskTitle: "Pong" },
	} as unknown as Record<string, Pane>;
	let turns = 0;
	let answer = "";
	for (let from = "a"; turns < 100; from = from === "a" ? "b" : "a") {
		const to = from === "a" ? "b" : "a";
		const send = () => true;
		answer = tellSession(
			{ from, to, text: "ok" },
			panes,
			DEFAULT_PROFILE_ID,
			send,
		);
		if (!answer.startsWith("Sent")) break;
		turns++;
	}
	expect(turns).toBe(20);
	expect(answer).toContain("Don't retry");
});
