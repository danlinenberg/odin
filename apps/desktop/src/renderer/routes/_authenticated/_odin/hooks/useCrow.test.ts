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
