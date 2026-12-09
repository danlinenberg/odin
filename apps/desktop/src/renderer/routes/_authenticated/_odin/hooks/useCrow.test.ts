import { expect, test } from "bun:test";
import { useClaudeCommand } from "renderer/stores/claude-command";
import { useTabsStore } from "renderer/stores/tabs/store";
import type { Pane } from "renderer/stores/tabs/types";
import { DEFAULT_PROFILE_ID } from "shared/odin-profile";
import { awayProfile, crowCli, crowScreenRepair } from "./useCrow";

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
