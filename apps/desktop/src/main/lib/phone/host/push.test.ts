import { afterAll, beforeEach, expect, setSystemTime, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startRelay } from "@odin/relay";
import { pushRelay } from "../push-send";
import { createHostPush, laptop } from "./push";
import { askedSince, endedTurns, hostPhoneRouter, shell } from "./router";
import { hostPaths, phoneUse, procs, tmux } from "./sessions";

// A host with one session, Odin's relay with a test key, and Apple played by the test.
const home = mkdtempSync(join(tmpdir(), "odin-host-push-"));
const before = {
	home: hostPaths.home,
	run: tmux.run,
	claudeParents: procs.claudeParents,
	up: laptop.up,
	url: pushRelay.url,
};
hostPaths.home = home;
const SESSION = "11111111-2222-3333-4444-555555555555";
const PROMPT = "❯ \n  ? for shortcuts\n";
let screen = PROMPT;
procs.claudeParents = async () => new Set(["101"]);
tmux.run = async (args) =>
	args[0] === "list-sessions" ? `odin-${SESSION}\t101\t1000\n` : screen;
let up = true;
laptop.up = async () => up;

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pushed: { aps: { alert?: { body: string } }; ended: number[] }[] = [];
let apple = 200;
const relay = startRelay({
	port: 0,
	hostname: "127.0.0.1",
	push: {
		keyId: "ABC123DEFG",
		teamId: "TEAM123456",
		topic: "com.example.odin",
		key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
	},
	pushTransport: async (_host, _path, _headers, body) => {
		pushed.push(JSON.parse(body));
		return { status: apple };
	},
});
pushRelay.url = `http://127.0.0.1:${relay.port}/push`;

const START = Date.parse("2026-01-01T10:00:00Z");
let now = START;
const pass = (ms: number) => {
	now += ms;
	setSystemTime(now);
};
const project = join(home, ".claude", "projects", "-home-u-app");
mkdirSync(project, { recursive: true });
mkdirSync(hostPaths.dir, { recursive: true });
const board = join(hostPaths.dir, "board.json");
/** The laptop's last board: the session is Working there. */
const sendBoard = (column: string, statusAt: number, phoneAt?: number) => {
	writeFileSync(
		board,
		JSON.stringify({
			sessions: [
				{
					paneId: "p",
					title: "Ship it",
					sessionId: SESSION,
					column,
					statusAt,
					phoneAt,
				},
			],
		}),
	);
	utimesSync(board, now / 1000, now / 1000);
};
const reply = (at: number) =>
	writeFileSync(
		join(project, `${SESSION}.jsonl`),
		`${JSON.stringify({
			type: "assistant",
			timestamp: new Date(at).toISOString(),
			message: {
				role: "assistant",
				content: [{ type: "text", text: `Shipped at ${at}.` }],
				stop_reason: "end_turn",
			},
		})}\n`,
	);
/** Each test has its own phone: the relay takes one push per phone per 20 seconds. */
let phones = 0;
const pushFor = () => {
	const token = (++phones).toString(16).padStart(64, "0");
	return createHostPush({
		phones: () => [
			{
				key: "phone",
				name: "iPhone",
				added: "",
				push: { token, topic: "com.example.odin", sandbox: false },
			},
		],
	});
};

beforeEach(() => {
	now += 24 * 60 * 60_000;
	setSystemTime(now);
	up = true;
	apple = 200;
	screen = PROMPT;
	pushed.length = 0;
	askedSince.clear();
	sendBoard("working", now);
	phoneUse.mark(SESSION, now);
});
afterAll(() => {
	setSystemTime();
	hostPaths.home = before.home;
	tmux.run = before.run;
	procs.claudeParents = before.claudeParents;
	laptop.up = before.up;
	pushRelay.url = before.url;
	void relay.stop(true);
});

test("with the laptop away, a turn that ends here notifies the phone once", async () => {
	const tick = pushFor();
	await tick();
	up = false;
	pass(60_000);
	const ended = now;
	reply(ended);
	pass(1_000);
	await tick();
	// One miss may be a slow answer.
	expect(pushed).toEqual([]);
	await tick();
	expect(pushed.map((p) => [p.aps.alert?.body, p.ended])).toEqual([
		["A session is waiting on you", [ended]],
	]);
	pass(120_000);
	await tick();
	expect(pushed).toHaveLength(1);
});

test("with the laptop up, the host sends nothing; a turn it told of brings no second notification", async () => {
	const tick = pushFor();
	reply(now + 1_000);
	pass(5_000);
	await tick();
	await tick();
	expect(pushed).toEqual([]);
	up = false;
	pass(15_000);
	await tick();
	await tick();
	// The widget's count, with no banner.
	expect(pushed).toHaveLength(1);
	expect(pushed[0]?.aps.alert).toBeUndefined();
});

test("a question on the screen notifies too, though no turn ended", async () => {
	const tick = pushFor();
	reply(now - 60_000);
	await tick();
	up = false;
	pass(60_000);
	screen =
		" Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n Esc to cancel · Tab to amend\n";
	await tick();
	await tick();
	expect(pushed.map((p) => p.aps.alert?.body)).toEqual([
		"A session is waiting on you",
	]);
	// The same question later is the same end time.
	const first = await endedTurns();
	expect(first.map((turn) => turn.title)).toEqual(["Ship it"]);
	pass(120_000);
	expect(await endedTurns()).toEqual(first);
});

test("only a session driven from the phone notifies; the lock screen counts any", async () => {
	const endOne = async () => {
		const tick = pushFor();
		await tick();
		up = false;
		pass(60_000);
		reply(now);
		await tick();
		await tick();
		up = true;
		return pushed.splice(0).map((p) => [!!p.aps.alert, p.ended.length]);
	};
	const away = () => {
		pass(24 * 60 * 60_000);
		sendBoard("working", now);
	};
	// Last driven from the phone a day ago.
	away();
	expect(await endOne()).toEqual([[false, 1]]);
	// Driven through the laptop before it left.
	away();
	sendBoard("working", now, now);
	expect(await endOne()).toEqual([[true, 1]]);
	// A reply through this host.
	away();
	const run = shell.run;
	shell.run = async () => 0;
	await hostPhoneRouter
		.createCaller({})
		.reply({ paneId: SESSION, text: "go on" });
	shell.run = run;
	expect(await endOne()).toEqual([[true, 1]]);
});

test("a phone that deleted the app gets no more pushes", async () => {
	const tick = pushFor();
	await tick();
	up = false;
	apple = 410;
	reply(now + 1_000);
	pass(2_000);
	await tick();
	await tick();
	expect(pushed).toHaveLength(1);
	pass(120_000);
	reply(now);
	await tick();
	expect(pushed).toHaveLength(1);
});
