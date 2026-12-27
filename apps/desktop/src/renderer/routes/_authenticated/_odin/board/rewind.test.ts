import { describe, expect, test } from "bun:test";
import { rewindQuote, rewindRow, rewindTo, type Tui } from "./rewind";

const RULE = "─".repeat(60);

/** Claude's prompt and its /rewind menu, as far as rewindTo looks at them. */
function fakeClaude(prompts: string[], options = ["Restore conversation"]) {
	let at = prompts.length;
	let view: "prompt" | "list" | "confirm" = "prompt";
	let box = "";
	let option = 0;
	const kept = [...prompts];
	const cut = (text: string) => {
		const [first = "", ...rest] = text.split("\n");
		return rest.length || first.length > 20 ? `${first.slice(0, 20)}…` : first;
	};
	const screen = () => {
		if (view === "prompt") return `${RULE}\n❯ ${box}\n${RULE}\n`;
		if (view === "list")
			return [
				RULE,
				"  Restore the code and/or conversation to the point before…",
				...[...prompts.map(cut), "(current)"].flatMap((row, i) => [
					`  ${i === at ? "❯" : " "} ${row}`,
					"    No code changes",
				]),
				"  ↑/↓ to navigate · enter to continue · esc to cancel",
			].join("\n");
		return [
			RULE,
			"  Restore to the point before you sent this message:",
			...(prompts[at] ?? "").split("\n").map((line) => `  │ ${line}`),
			"  │ (42s ago)",
			"  The code will be unchanged.",
			...[...options, "Never mind"].map(
				(label, i) => `  ${i === option ? "❯" : " "} ${i + 1}. ${label}`,
			),
			"  enter to confirm · esc to go back",
		].join("\n");
	};
	const tui: Tui = {
		read: async () => screen(),
		sleep: async () => {},
		write: async (data) => {
			if (data.startsWith("\x15")) box = "";
			else if (data === "/rewind") box = data;
			else if (data === "\x1b[A") {
				if (view === "list") at = Math.max(0, at - 1);
			} else if (data === "\x1b[B") option++;
			else if (data === "\x1b") view = view === "confirm" ? "list" : "prompt";
			else if (data === "\r") {
				if (view === "prompt" && box === "/rewind") {
					view = "list";
					box = "";
				} else if (view === "list") view = "confirm";
				else if (view === "confirm") {
					if (options[option] === "Restore conversation") kept.length = at;
					box = prompts[at] ?? "";
					view = "prompt";
				}
			}
		},
	};
	return { tui, kept, screen };
}

describe("rewindTo", () => {
	test("goes back to before the message and leaves the box empty", async () => {
		const claude = fakeClaude(["start", "fix it", "thanks"]);
		expect(await rewindTo(claude.tui, "fix it", ["thanks"])).toBe(true);
		expect(claude.kept).toEqual(["start"]);
		expect(claude.screen()).toContain("❯ \n");
	});

	test("the same words sent twice are told apart", async () => {
		const claude = fakeClaude(["start", "again", "more", "again"]);
		expect(await rewindTo(claude.tui, "again", ["more", "again"])).toBe(true);
		expect(claude.kept).toEqual(["start"]);
	});

	test("finds a message the list cuts short", async () => {
		const long = "a first line that is quite long\nand a second";
		const claude = fakeClaude(["start", long]);
		expect(await rewindTo(claude.tui, long, [])).toBe(true);
		expect(claude.kept).toEqual(["start"]);
	});

	test("picks the conversation alone when code can be restored too", async () => {
		const claude = fakeClaude(
			["start", "fix it"],
			["Restore code and conversation", "Restore conversation"],
		);
		expect(await rewindTo(claude.tui, "fix it", [])).toBe(true);
		expect(claude.kept).toEqual(["start"]);
	});

	test("changes nothing when the message or the option isn't there", async () => {
		const gone = fakeClaude(["start", "fix it"]);
		expect(await rewindTo(gone.tui, "never sent", [])).toBe(false);
		expect(gone.kept).toEqual(["start", "fix it"]);
		expect(gone.screen()).toContain("❯ \n");

		const renamed = fakeClaude(["start", "fix it"], ["Something new"]);
		expect(await rewindTo(renamed.tui, "fix it", [])).toBe(false);
		expect(renamed.kept).toEqual(["start", "fix it"]);
		expect(renamed.screen()).toContain("❯ \n");
	});
});

test("reads nothing off a screen without the menu", () => {
	expect(rewindRow("❯ hello")).toBeNull();
	expect(rewindQuote("│ hello")).toBeNull();
});
