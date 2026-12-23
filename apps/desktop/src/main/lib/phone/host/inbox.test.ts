import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { typedItem } from "renderer/routes/_authenticated/_odin/hooks/useAwayTasksSync";
import { AWAY_INBOX_PY } from "../../remote-host/away";
import { addedTasks, doneMarks } from "./inbox";
import { hostPhoneRouter, images, sentImages, shell } from "./router";
import { hostPaths, tmux } from "./sessions";

const SESSION = "11111111-2222-3333-4444-555555555555";
let dir = "";
let home = "";
const night = () => join(dir, ".odin", "night");
const caller = () => hostPhoneRouter.createCaller({});
const killed: string[][] = [];
const started: string[] = [];

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "odin-host-inbox-"));
	mkdirSync(night(), { recursive: true });
	home = hostPaths.home;
	hostPaths.home = dir;
	writeFileSync(
		join(night(), "away.json"),
		JSON.stringify({ until: Date.now() / 1000 + 3600, tasks: [] }),
	);
	killed.length = 0;
	started.length = 0;
	tmux.run = async (args) => {
		if (args[0] === "list-sessions") return `odin-${SESSION}\tclaude\n`;
		if (args[0] === "kill-session") killed.push(args);
		return "";
	};
	shell.startTask = async (key) => {
		started.push(key);
		return { code: 0, out: SESSION };
	};
});
afterEach(() => {
	hostPaths.home = home;
	rmSync(dir, { recursive: true, force: true });
});

describe("the phone with the Mac away: New task", () => {
	test("keeps it for the Mac, and Start starts it here", async () => {
		await caller().add({ text: "Fix the gate\nbefore Friday", start: false });
		const [task] = addedTasks();
		expect(task).toMatchObject({
			title: "Fix the gate",
			text: "Fix the gate\nbefore Friday",
		});
		expect(task.key).toMatch(/^task:[0-9a-f-]{36}$/);
		expect(started).toEqual([]);
		const answer = await caller().add({ text: "Ship it", start: true });
		expect(answer).toMatchObject({ paneId: SESSION });
		expect(started).toEqual([addedTasks()[1].key]);
	});

	test("Start on a task the Mac left refuses context instead of dropping it", async () => {
		await expect(
			caller().start({ id: "task:1", context: "Keep it short" }),
		).rejects.toThrow("context can't be added here");
		expect(started).toEqual([]);
		await caller().start({ id: "task:1" });
		expect(started).toEqual(["task:1"]);
	});

	test("takes the files the phone uploaded here, named under the text", async () => {
		const photo = join(hostPaths.attachments, "1-abc.png");
		await caller().add({ text: "Fix the gate", paths: [photo] });
		await caller().add({ text: "", paths: [photo] });
		expect(addedTasks().map((task) => task.text)).toEqual([
			`Fix the gate\n\n${photo}`,
			`From my phone\n\n${photo}`,
		]);
	});

	test("refuses a file that isn't here, and a host the Mac left nothing on", async () => {
		await expect(
			caller().add({ text: "x", paths: ["/Users/me/.odin/attachments/a.png"] }),
		).rejects.toThrow(/went to your Mac/);
		expect(addedTasks()).toEqual([]);
		rmSync(join(night(), "away.json"));
		await expect(caller().add({ text: "x" })).rejects.toThrow(
			/Tasks with the Mac closed is off.*Settings > Remote > Phone/,
		);
		expect(addedTasks()).toEqual([]);
	});

	test("says the Mac's list ran out, not that the switch is off", async () => {
		writeFileSync(join(night(), "away.json"), JSON.stringify({ until: 1 }));
		await expect(caller().add({ text: "x" })).rejects.toThrow(
			/hasn't sent its tasks here for 3 days/,
		);
	});

	test("the Mac takes it in as a Tasks row with the same key", () => {
		const item = typedItem({
			key: "task:abc",
			title: "Fix the gate",
			text: "Fix the gate\nbefore Friday",
			at: 1,
		});
		expect(item).toMatchObject({ key: "task:abc", title: "Fix the gate" });
	});
});

describe("the phone with the Mac away: a question card's answer", () => {
	test("types its keys into the session here, as bytes", async () => {
		const typed: string[][] = [];
		const run = tmux.run;
		tmux.run = async (args) => {
			if (args[0] === "send-keys") typed.push(args.slice(3));
			return run(args);
		};
		await caller().keys({ paneId: SESSION, keys: ["2", "\x1b[B", "\r"] });
		await caller().key({ paneId: SESSION, key: "esc" });
		expect(typed).toEqual([
			["-H", "32"],
			["-H", "1b", "5b", "42"],
			["-H", "d"],
			["-H", "1b"],
		]);
		await expect(
			caller().keys({ paneId: SESSION, keys: ["\x03"] }),
		).rejects.toThrow();
	});
});

describe("the phone with the Mac away: the Terminal view", () => {
	test("reads the session's screen here, rows as drawn", async () => {
		const run = tmux.run;
		tmux.run = async (args) =>
			args[0] === "capture-pane"
				? "> fix the gate   \n\n  ❯ 1. Yes\n    2. No  \n\n\n"
				: run(args);
		expect(await caller().terminal({ paneId: SESSION })).toMatchObject({
			screen: "> fix the gate\n\n  ❯ 1. Yes\n    2. No",
		});
		await expect(
			caller().terminal({ paneId: "99999999-2222-3333-4444-555555555555" }),
		).rejects.toThrow();
	});

	test("types a key by name, and no name outside the list", async () => {
		const typed: string[][] = [];
		const run = tmux.run;
		tmux.run = async (args) => {
			if (args[0] === "send-keys") typed.push(args.slice(3));
			return run(args);
		};
		for (const key of ["up", "down", "ctrl-c", "enter", "2"] as const)
			await caller().key({ paneId: SESSION, key });
		expect(typed).toEqual([
			["-H", "1b", "5b", "41"],
			["-H", "1b", "5b", "42"],
			["-H", "3"],
			["-H", "d"],
			["-H", "32"],
		]);
		for (const key of ["ctrl-d", "\x03", "rm -rf ~\r", "4", "", "Enter"])
			await expect(
				caller().key({ paneId: SESSION, key: key as "enter" }),
			).rejects.toThrow();
		expect(typed).toHaveLength(5);
	});
});

describe("the phone with the Mac away: a reply's photo", () => {
	test("shows as a thumbnail when it was uploaded here, shrunk or small as it is", async () => {
		const shrink = images.shrink;
		const dir = hostPaths.attachments;
		mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, "1-abc.png"), "png");
		writeFileSync(join(dir, "2-def.jpg"), "jpg");
		images.shrink = async (path) =>
			path.endsWith(".png") ? Buffer.from("small") : null;
		try {
			expect(
				await sentImages(
					`${join(dir, "1-abc.png")}\n${join(dir, "2-def.jpg")}\n/etc/secret.png\nFix this too`,
				),
			).toEqual([
				`data:image/jpeg;base64,${Buffer.from("small").toString("base64")}`,
				`data:image/jpeg;base64,${Buffer.from("jpg").toString("base64")}`,
			]);
		} finally {
			images.shrink = shrink;
		}
	});
});

describe("the phone with the Mac away: Done", () => {
	test("ends the session and keeps its task for the Mac to mark done", async () => {
		writeFileSync(
			join(night(), "ran.jsonl"),
			`${JSON.stringify({ key: "jira:A-1", sessionId: SESSION })}\n`,
		);
		await caller().done({ paneId: SESSION });
		expect(killed).toEqual([["kill-session", "-t", `odin-${SESSION}`]]);
		expect(doneMarks()).toMatchObject([
			{ key: "jira:A-1", sessionId: SESSION },
		]);
		// And the backlog leaves it out.
		const board = await caller().board();
		expect(board.backlog.map((row) => row.id)).not.toContain("jira:A-1");
	});

	test("ends the session with Tasks with the Mac closed off too", async () => {
		rmSync(join(night(), "away.json"));
		await caller().done({ paneId: SESSION });
		expect(killed).toEqual([["kill-session", "-t", `odin-${SESSION}`]]);
		// The Mac reads no inbox with the switch off: nothing is kept for it.
		expect(doneMarks()).toEqual([]);
	});
});

describe("the Mac reads and clears what the phone did", () => {
	const inbox = (...args: string[]) =>
		JSON.parse(
			spawnSync("python3", ["-I", "-c", AWAY_INBOX_PY, ...args], {
				env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: dir },
			})
				.stdout.toString()
				.trim(),
		);

	test("lists both, then drops what it took in", () => {
		writeFileSync(
			join(night(), "added.jsonl"),
			`${JSON.stringify({ key: "task:1", at: 10 })}\n${JSON.stringify({ key: "task:2", at: 20 })}\n`,
		);
		writeFileSync(
			join(night(), "done.jsonl"),
			`${JSON.stringify({ sessionId: "s", at: 15 })}\n`,
		);
		expect(inbox()).toEqual({
			added: [
				{ key: "task:1", at: 10 },
				{ key: "task:2", at: 20 },
			],
			done: [{ sessionId: "s", at: 15 }],
		});
		expect(inbox("15")).toEqual({
			added: [{ key: "task:2", at: 20 }],
			done: [],
		});
		expect(existsSync(join(night(), "done.jsonl"))).toBe(true);
		expect(readFileSync(join(night(), "done.jsonl"), "utf8")).toBe("");
	});

	test("drops what was typed alone, so a Done mark still hides its task and session", async () => {
		writeFileSync(
			join(night(), "away.json"),
			JSON.stringify({
				until: Date.now() / 1000 + 3600,
				tasks: [{ key: "task:1", title: "Ship it" }],
			}),
		);
		writeFileSync(
			join(night(), "added.jsonl"),
			`${JSON.stringify({ key: "task:2", at: 10 })}\n`,
		);
		writeFileSync(
			join(night(), "done.jsonl"),
			`${JSON.stringify({ key: "task:1", sessionId: "", title: "Ship it", at: 15 })}\n`,
		);
		expect(inbox("20", "added.jsonl")).toEqual({
			added: [],
			done: [{ key: "task:1", sessionId: "", title: "Ship it", at: 15 }],
		});
		expect((await caller().board()).backlog).toEqual([]);
		expect(inbox("20", "done.jsonl").done).toEqual([]);
	});
});
