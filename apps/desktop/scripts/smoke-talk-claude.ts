/**
 * The smoke test's stand-in for Claude Code's voice input: while Space is held
 * it "hears" the next line of $HOME/talk a word at a time, drawn in the input
 * box like the real one, and answers what is sent to it.
 *
 *   bun smoke-talk-claude.ts <session id>
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const paneId = process.env.ODIN_PANE_ID ?? "";
const odin = `http://127.0.0.1:${process.env.ODIN_PORT}`;
const transcript = join(
	homedir(),
	".claude",
	"projects",
	"smoke",
	`${process.argv[2]}.jsonl`,
);
// Each line: what I say | what Claude answers, or | what it says before it
// looks something up | the answer.
const lines = readFileSync(join(homedir(), "talk"), "utf8")
	.trim()
	.split("\n")
	.map((line) => line.split("|"));

const CTRL_U = "\u0015";
const PASTE_START = "\u001b[200~";
const PASTE_END = "\u001b[201~";

let input = "";
let words: string[] | null = null;
let heldAt = 0;
let turn = 0;

function draw() {
	const rule = "─".repeat(40);
	const footer = words ? "listening…" : "? for shortcuts";
	process.stdout.write(
		`\u001b[2J\u001b[H${rule}\r\n❯ ${input}${words ? "▅" : ""}\r\n${rule}\r\n  ${footer}`,
	);
}

const log = (role: "user" | "assistant", text: string) =>
	appendFileSync(
		transcript,
		`${JSON.stringify({
			type: role,
			timestamp: new Date().toISOString(),
			message: {
				role,
				content: role === "user" ? text : [{ type: "text", text }],
			},
		})}\n`,
	);

async function answer(asked: string) {
	const note = await fetch(`${odin}/gsd/brief?pane=${paneId}`);
	writeFileSync(join(homedir(), "talk-note"), await note.text());
	log("user", asked);
	await Bun.sleep(1500);
	for (const [i, text] of (lines[turn++]?.slice(1) ?? ["Nothing."]).entries()) {
		if (i > 0) await Bun.sleep(4000);
		log("assistant", text);
	}
	await fetch(
		`${odin}/hook/complete?${new URLSearchParams({ paneId, eventType: "Stop" })}`,
	);
}

setInterval(() => {
	if (!words) return;
	if (Date.now() - heldAt > 600) words = null;
	else input = [input, words.shift()].filter(Boolean).join(" ");
	draw();
}, 150);

process.stdin.setRawMode(true);
process.stdin.on("data", (data) => {
	const keys = data.toString();
	if (keys.startsWith(PASTE_START))
		input = keys.slice(PASTE_START.length, keys.indexOf(PASTE_END));
	else if (/^ +$/.test(keys)) {
		heldAt = Date.now();
		words ??= (lines[turn]?.[0] ?? "").split(" ");
	} else if (keys.includes(CTRL_U)) input = "";
	else if (keys === "\r" && input) {
		void answer(input);
		input = "";
	}
	draw();
});
draw();
