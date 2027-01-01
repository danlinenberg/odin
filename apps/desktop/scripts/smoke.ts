/**
 * Smoke test for Odin's main flows, against the BUILT app in a throwaway home.
 *
 *   bun run compile:app && bun run smoke        # from apps/desktop
 *
 * Boots dist/ with HOME, ODIN_HOME_DIR, TMPDIR and the Chromium profile all in
 * a fresh /tmp dir - the pty-daemon socket and manifest hang off those, so it
 * can't adopt a running Odin's daemon or take its single-instance lock - then
 * drives the renderer over CDP the way a person would: click the rail, write
 * a task down, add a profile, press ⌘F, start a session (on a fake `claude`)
 * and mark it done. Exits 1 with a list of what broke;
 * SMOKE_SHOTS_DIR=<dir> also saves a screenshot of every failed step.
 * On a Linux box with no screen: ELECTRON_DISABLE_SANDBOX=1 xvfb-run -a bun run smoke.
 *
 * Dependency-free (Bun WebSocket + fetch), like the other cdp-*.ts scripts.
 */
import { spawn } from "node:child_process";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import {
	connectChannel,
	connectSocket,
	generateKeyPair,
	websocketPipe,
} from "@odin/channel";
import electronBinary from "electron";
import { MAX_TURNS } from "../src/main/lib/agent-talk/logic";
import { topicSummaries } from "../src/main/lib/agent-talk/overlap-logic";
import { CONNECT_NOTE_START } from "../src/shared/session-group";

const APP_DIR = join(import.meta.dir, "..");
const SHOTS = process.env.SMOKE_SHOTS_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const WIN = process.platform === "win32";
// Windows reads Ctrl where macOS reads Cmd. Its Search adds Shift, so Ctrl+F
// stays the terminal's find (hotkeys/registry.ts).
const MOD = WIN ? "ctrlKey" : "metaKey";
const SEARCH = WIN ? "ctrlKey: true, shiftKey: true" : "metaKey: true";
const SEARCH_ALL = WIN ? "ctrlKey: true" : "metaKey: true";
// Short root: Darwin caps a unix socket path at 104 bytes.
const home = mkdtempSync(join(WIN ? tmpdir() : "/tmp", "odin-smoke-"));
const env: Record<string, string | undefined> = {
	...process.env,
	HOME: home,
	// Windows takes the home and temp dirs from these, not HOME and TMPDIR.
	USERPROFILE: home,
	TEMP: home,
	TMP: home,
	ODIN_HOME_DIR: join(home, ".odin"),
	TMPDIR: home,
	NODE_ENV: "production",
	// No Dock icon, and the window never takes focus from the user.
	ODIN_SMOKE: "1",
};
// Set inside an Odin terminal; it would boot Electron as plain node.
delete env.ELECTRON_RUN_AS_NODE;

// A crow conversation an earlier run left open: it has to survive the
// restart and take the next ask.
const QUESTION = "Smoke question";
mkdirSync(join(home, ".odin"));
writeFileSync(
	join(home, ".odin", "app-state.json"),
	JSON.stringify({
		tabsState: {
			tabs: [
				{
					id: "tab-smoke-question",
					name: QUESTION,
					workspaceId: "smoke-workspace",
					createdAt: 0,
					layout: "pane-smoke-question",
				},
			],
			panes: {
				"pane-smoke-question": {
					id: "pane-smoke-question",
					tabId: "tab-smoke-question",
					type: "terminal",
					name: QUESTION,
					claudeSessionId: crypto.randomUUID(),
					// Its workspace is made up, so nothing else can say where it ran.
					initialCwd: home,
					odinTags: ["question"],
				},
				// What a late change leaves when its pane has closed: no id, tab
				// or type. The main process refuses a board that holds one, so the
				// window must drop it, or nothing below reaches the phone.
				"pane-smoke-broken": { status: "idle" },
			},
		},
	}),
);

// Agent to agent: a teammate's question waiting for a Let it in, and a
// conversation of this Odin's whose answer came from one of their sessions.
const now = Date.now();
writeFileSync(
	join(home, ".odin", "agent-talk.json"),
	JSON.stringify({
		conversations: {
			aaaaaaaaaaaaaaaaaaaaaaaa: {
				peer: "teammate-alex",
				name: "Alex",
				question: "waiting",
				at: now,
				messages: [
					{
						mine: false,
						unseen: true,
						at: now,
						text: "Smoke migration question: which env ran it?",
					},
				],
			},
			// Asked by a session closed since, and nobody answered: taken back.
			cccccccccccccccccccccccc: {
				peer: "teammate-sam",
				name: "Sam",
				paneId: "pane-smoke-closed",
				at: now - 2,
				messages: [
					{ mine: true, pending: true, at: now - 2, text: "Smoke closed ask" },
				],
			},
			// Settled, and out of turns: listed on the page, not counted on the rail.
			dddddddddddddddddddddddd: {
				peer: "teammate-sam",
				name: "Sam",
				at: now - 4,
				doneAt: now - 4,
				messages: Array.from({ length: MAX_TURNS }, () => ({
					mine: false,
					at: now - 4,
					text: "Smoke settled topic",
				})),
			},
			bbbbbbbbbbbbbbbbbbbbbbbb: {
				peer: "teammate-riley",
				name: "Riley",
				paneId: "pane-smoke-question",
				at: now - 1,
				digest: {
					turns: 3,
					topic: "Smoke refund topic",
					gist: "Smoke digest: Riley's agent answered.",
				},
				messages: [
					{ mine: true, at: now - 4, text: "Smoke ask to Riley" },
					{
						mine: false,
						odin: true,
						at: now - 3,
						text: "Smoke note: Riley let your question in.",
					},
					{
						mine: false,
						at: now - 2,
						text: `Smoke answer from Riley's session\n\n${"It ran on staging first. ".repeat(12)}\n\nSmoke last line`,
						summary: { said: "Smoke summary.", asks: "Smoke ask back?" },
						session: { id: "pane-r1", title: "Smoke refund job" },
					},
				],
			},
		},
	}),
);

// Sam's session is about a topic this Odin follows: Huginn asks to connect.
const TOPIC = "Smoke onboarding topic";
const odinConfig = join(home, ".config", "odin.json");
mkdirSync(join(home, ".config"), { recursive: true });
writeFileSync(odinConfig, JSON.stringify({ agentTalk: { topics: [TOPIC] } }));
writeFileSync(
	join(home, ".odin", "agent-overlap.json"),
	JSON.stringify({
		matches: {
			eeeeeeeeeeeeeeeeeeeeeeee: {
				peer: "teammate-sam",
				paneId: topicSummaries([TOPIC])[0].id,
				theirSession: "pane-s1",
				about: "Smoke shorter sign-up",
				at: now,
			},
			ffffffffffffffffffffffff: {
				peer: "teammate-sam",
				paneId: topicSummaries([TOPIC])[0].id,
				theirSession: "pane-s2",
				about: "Smoke welcome email",
				at: now + 1,
			},
		},
	}),
);

// A teammate to ask, whose Odin never answers.
writeFileSync(
	join(home, ".odin", "agent-team.json"),
	JSON.stringify({
		peers: {
			"teammate-sam": {
				name: "Sam",
				relay: "ws://127.0.0.1:9",
				at: now,
				linked: true,
			},
		},
		requests: {},
	}),
);

// Messages in two languages, so a draft offers the one it is not in.
writeFileSync(
	join(home, ".odin", "voice.json"),
	JSON.stringify({ samples: ["merged", "checking", "סגור", "סבבה"] }),
);

// Phone access off, and a relay on a dead local port: the phone step must
// not dial Odin's real relay from CI.
writeFileSync(
	join(home, ".odin", "phone.json"),
	JSON.stringify({ enabled: false, relay: "ws://127.0.0.1:9" }),
);

// A checkout for sessions to start in, and a stand-in for Claude Code: it
// records how Odin invoked it and the pane it runs in, then stays alive the
// way a working session does.
// Directly in home, so Odin doesn't detect a default folder from it: the first
// start has none, and the step on that sets this one after.
const repo = join(home, "smoke-repo");
mkdirSync(repo, { recursive: true });
writeFileSync(
	join(home, ".gitconfig"),
	"[user]\n\tname = Odin Smoke\n\temail = smoke@odin.local\n",
);
for (const args of [
	["init", "-q", "-b", "main"],
	["commit", "-q", "--allow-empty", "-m", "init"],
])
	Bun.spawnSync(["git", "-C", repo, ...args], { env: { ...env } });
delete env.DAN_DEFAULT_REPO;
// Either would point the app at the real config or shell setup.
delete env.ODIN_CONFIG_PATH;
delete env.ZDOTDIR;
mkdirSync(join(home, "bin"));
writeFileSync(
	join(home, "bin", "claude"),
	// One file per run, named by pid (exec keeps it), moved into place whole.
	// A --session-id launch leaves a transcript, like the real one: Resume
	// refuses an id Claude never saved. Git Bash's $$ isn't the Windows pid,
	// and its exec starts a new process, so there it names the file by the
	// Windows pid and stays alive itself.
	// `auth login` prints its link the way the real one does and waits for the
	// approval ($HOME/login-ok); each run is a line in $HOME/logins.
	// $HOME/talk turns it into the one that hears (smoke-talk-claude.ts).
	`#!/bin/sh\nif [ "$1 $2" = "auth status" ]; then echo '{"loggedIn":true}'; exit 0; fi\nif [ "$1 $2" = "auth login" ]; then echo run >> "$HOME/logins"; u="https://claude.example.com/login?n=$(wc -l < "$HOME/logins" | tr -d ' ')"; printf "If the browser didn't open, visit:\\n\\033]8;;%s\\007%s\\033]8;;\\007\\nPaste code here if prompted > " "$u" "$u"; i=0; while [ $i -lt 120 ]; do [ -e "$HOME/login-ok" ] && exit 0; sleep 1; i=$((i+1)); done; exit 1; fi\np=$$; [ -r /proc/$$/winpid ] && p=$(cat /proc/$$/winpid)\nfor a; do [ "$prev" = --session-id ] && sid=$a && mkdir -p "$HOME/.claude/projects/smoke" && : > "$HOME/.claude/projects/smoke/$a.jsonl"; prev=$a; done\nprintf '%s %s' "$ODIN_PORT" "$ODIN_PANE_ID" > "$HOME/pane-$p"\nprintf '%s\\n' "$@" > "$HOME/.claude-$p"\nmv "$HOME/.claude-$p" "$HOME/claude-$p.args"\necho "fake claude is working"\ni=0; while [ $i -lt 600 ]; do [ -e "$HOME/idle-$p" ] && { rm "$HOME/idle-$p"; printf '%s\\n' "────────────────────" "❯ " "────────────────────" "  ? for shortcuts"; }; [ -e "$HOME/talk" ] && [ -n "$sid" ] && exec "${process.execPath}" "${join(import.meta.dir, "smoke-talk-claude.ts")}" "$sid"; sleep 1; i=$((i+1)); done\n`,
	{ mode: 0o755 },
);
// A Mac without the Command Line Tools: /usr/bin/git is Apple's stub, which
// fails with xcode-select's note. $HOME/no-git turns this fake into that stub.
if (!WIN)
	writeFileSync(
		join(home, "bin", "git"),
		`#!/bin/sh\nif [ -e "$HOME/no-git" ]; then echo "xcode-select: note: No developer tools were found, requesting install." >&2; exit 1; fi\nexec /usr/bin/git "$@"\n`,
		{ mode: 0o755 },
	);
// Windows names it Path, and two keys would leave the child either one.
const PATH = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
env[PATH] = `${join(home, "bin")}${delimiter}${env[PATH]}`;
// Sessions run in a login shell, which reads these after macOS's path_helper
// has reordered PATH - so the fake beats a real claude in /opt/homebrew/bin.
for (const profile of [".zprofile", ".bash_profile"])
	writeFileSync(join(home, profile), 'export PATH="$HOME/bin:$PATH"\n');

const app = spawn(
	electronBinary as unknown as string,
	[
		// The main process, for the full-screen flow: a key sent over CDP skips
		// Electron's own key handling, one sent from there doesn't.
		"--inspect=0",
		APP_DIR,
		// 0 = any free port: agents run smoke in parallel worktrees.
		"--remote-debugging-port=0",
		`--user-data-dir=${join(home, "chromium")}`,
	],
	{ env, stdio: ["ignore", "pipe", "pipe"] },
);
let appLog = "";
app.stdout?.on("data", (c) => {
	appLog += c;
});
app.stderr?.on("data", (c) => {
	appLog += c;
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function quit(code: number): Promise<never> {
	app.kill("SIGTERM");
	await Promise.race([new Promise((r) => app.once("exit", r)), sleep(5000)]);
	// The terminal-host daemon, pty-daemon and host-service outlive the app by
	// design. Whatever still holds a file under the throwaway home (or names
	// it in its argv) is one of them - nothing else on the machine does.
	if (WIN) {
		Bun.spawnSync([
			"powershell",
			"-NoProfile",
			"-Command",
			`Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${home}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`,
		]);
	} else {
		const holders = Bun.spawnSync(["lsof", "-t", "+D", home]).stdout.toString();
		for (const pid of new Set(holders.split("\n").filter(Boolean))) {
			try {
				process.kill(Number(pid), "SIGKILL");
			} catch {}
		}
		Bun.spawnSync(["pkill", "-9", "-f", home]);
	}
	// Windows can still hold a file open for a moment after the kill.
	try {
		rmSync(home, { recursive: true, force: true });
	} catch {}
	process.exit(code);
}
setTimeout(() => {
	console.error("FAIL smoke timed out\n", appLog.slice(-4000));
	void quit(1);
}, 480_000).unref();

// --- CDP ---------------------------------------------------------------------
type Target = { type: string; url: string; webSocketDebuggerUrl?: string };
let target: Target | undefined;
const portFile = join(home, "chromium", "DevToolsActivePort");
for (let i = 0; i < 60 && !target; i++) {
	await sleep(1000);
	// Chromium writes the port it picked as the first line of this file.
	let port = "";
	try {
		port = readFileSync(portFile, "utf8").split("\n")[0];
	} catch {
		// Not there yet, or Windows has it locked while Chromium writes it.
	}
	if (!port) continue;
	const targets = (await fetch(`http://127.0.0.1:${port}/json/list`)
		.then((r) => r.json())
		.catch(() => [])) as Target[];
	target = targets.find(
		(t) => t.type === "page" && t.url.includes("index.html"),
	);
}
if (!target?.webSocketDebuggerUrl) {
	console.error("FAIL no renderer page came up\n", appLog.slice(-4000));
	await quit(1);
}

const exceptions: string[] = [];
/** Every alert or confirm the page opened, each answered with Cancel. */
const dialogs: string[] = [];
const ws = new WebSocket(target?.webSocketDebuggerUrl as string);
let nextId = 1;
const pending = new Map<number, (m: CdpReply) => void>();
type CdpReply = { error?: { message: string }; result?: CdpResult };
type CdpResult = {
	result?: { value?: unknown };
	exceptionDetails?: { text: string };
	data?: string;
};
ws.onmessage = (e) => {
	const m = JSON.parse(String(e.data));
	if (m.method === "Runtime.exceptionThrown") {
		const d = m.params.exceptionDetails;
		exceptions.push(d.exception?.description ?? d.text);
	}
	if (m.method === "Page.javascriptDialogOpening") {
		dialogs.push(m.params.message);
		void send("Page.handleJavaScriptDialog", { accept: false });
	}
	pending.get(m.id)?.(m);
	pending.delete(m.id);
};
await new Promise((r) => {
	ws.onopen = r;
});
function send(method: string, params: object = {}): Promise<CdpResult> {
	const id = nextId++;
	ws.send(JSON.stringify({ id, method, params }));
	return new Promise((resolve, reject) =>
		pending.set(id, (m) =>
			m.error ? reject(new Error(m.error.message)) : resolve(m.result ?? {}),
		),
	);
}
// A system box opened before this attached blocks the page, and with it every
// call below: say so now rather than at the smoke's own time limit.
const attached = await Promise.race([
	Promise.all([send("Page.enable"), send("Runtime.enable")]),
	sleep(30_000),
]);
if (!attached) {
	console.error("FAIL the page is blocked: did a dialog open at launch?");
	await quit(1);
}

// Helpers for page expressions, re-declared on every call so a renderer
// reload can't drop them. CDP can attach before <body> exists, so nothing here
// may assume it - a throw there failed boot at once instead of waiting. A control's label is its aria-label, else its
// title, else its text - the rail is icon buttons, Settings is links.
const IN_PAGE = `
	var __label = (e) => (e.getAttribute("aria-label") || e.getAttribute("title") || e.textContent || "").trim();
	var __find = (selector, label, within = document) =>
		[...within.querySelectorAll(selector)].find((e) => __label(e).startsWith(label));
	var __text = () => (document.body?.innerText ?? "").toLowerCase();
`;

/** Evaluate in the page; the value comes back by value. */
async function page<T>(expression: string): Promise<T> {
	const { result, exceptionDetails } = await send("Runtime.evaluate", {
		expression: `${IN_PAGE}\n${expression}`,
		returnByValue: true,
		awaitPromise: true,
	});
	if (exceptionDetails) throw new Error(exceptionDetails.text);
	return result?.value as T;
}

/** Click the first `selector` whose label starts with `label`. */
async function click(selector: string, label: string) {
	const found = await page<boolean>(
		`(() => { const e = __find(${JSON.stringify(selector)}, ${JSON.stringify(label)}); e?.click(); return !!e; })()`,
	);
	if (!found) throw new Error(`no ${selector} labelled "${label}"`);
	await sleep(400);
}
/**
 * Done on a session still Working pops an AlertDialog asking first: click its
 * "Done anyway" button if it's up. Nothing to do when it isn't - the session
 * had every to-do ticked and wasn't Working.
 */
async function confirmDoneAnyway() {
	await page<boolean>(
		`(() => { const e = __find("button", "Done anyway"); e?.click(); return !!e; })()`,
	);
	await sleep(200);
}

/**
 * A real mouse click on `selector`, for focus-driven UI: `.click()` and
 * `.focus()` from a script don't move focus the way a pointer does.
 */
async function mouseClick(selector: string) {
	const at = await page<{ x: number; y: number } | null>(`(() => {
		const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
		return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
	})()`);
	if (!at) throw new Error(`no ${selector} to click`);
	for (const type of ["mousePressed", "mouseReleased"])
		await send("Input.dispatchMouseEvent", {
			type,
			...at,
			button: "left",
			buttons: type === "mousePressed" ? 1 : 0,
			clickCount: 1,
		});
	await sleep(400);
}
/** Type into a React-controlled field the way a keystroke would. */
async function fill(selector: string, value: string) {
	const type = () =>
		page<boolean>(`(() => {
		const el = document.querySelector(${JSON.stringify(selector)});
		if (!el) return false;
		el.focus();
		Object.getOwnPropertyDescriptor(el.constructor.prototype, "value").set.call(el, ${JSON.stringify(value)});
		el.dispatchEvent(new Event("input", { bubbles: true }));
		return true;
	})()`);
	// The page that holds it may still be loading on a busy runner.
	for (const end = Date.now() + 5_000; !(await type()); await sleep(200))
		if (Date.now() > end) throw new Error(`no field ${selector}`);
}
/** Pastes a screenshot in a text box: it is saved, shows under it, and a click removes it. */
async function pasteImage(label: string) {
	await page(`(async () => {
		const canvas = Object.assign(document.createElement("canvas"), { width: 80, height: 80 });
		canvas.getContext("2d").fillRect(0, 0, 40, 40);
		const blob = await new Promise((done) => canvas.toBlob(done));
		const clipboardData = new DataTransfer();
		clipboardData.items.add(new File([blob], "image.png", { type: "image/png" }));
		__find("textarea", ${JSON.stringify(label)}).dispatchEvent(
			new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
		);
	})()`);
	await sleep(1000);
	await click('form button:has(img[src^="odin-attachment:"])', "Remove");
}
/** Picks the first hit for `title` in Simple mode's Search all, and waits for its page. */
async function searchFor(title: string) {
	await click("button", "Search all");
	await fill("[cmdk-input]", title);
	await sleep(800);
	await click("[cmdk-item]", title);
	const open = `[document.querySelector("article h2")?.textContent, document.querySelector('article [aria-label="Task name"]')?.value].includes(${JSON.stringify(title)})`;
	for (const end = Date.now() + 5_000; !(await page<boolean>(open)); ) {
		if (Date.now() > end) throw new Error(`Search all did not open ${title}`);
		await sleep(200);
	}
}
/** The New Task shortcut, which writes a task down from any screen. */
async function openQuickAdd() {
	const keys =
		process.platform === "darwin"
			? "metaKey: true"
			: "ctrlKey: true, altKey: true";
	await page(
		`document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", shiftKey: true, ${keys}, bubbles: true }))`,
	);
	await sleep(400);
}
/**
 * On a busy machine, as a CI runner is, the launch gate queues a session
 * instead of starting it. The card's Start now is how a person gets past it.
 */
async function passLaunchGate() {
	await page(
		`document.querySelector('button[title="Start this session now, gate or no gate"]')?.click()`,
	);
}
/** Fill the New task dialog and start it, with Start now switched on. */
async function startNewTask(prompt: string) {
	const dialog = '[role="dialog"][aria-label="New task"]';
	await fill(`${dialog} textarea`, prompt);
	await page(`(() => {
		const box = [...document.querySelectorAll(${JSON.stringify(`${dialog} label`)})]
			.find((e) => e.textContent.includes("Start now"))?.querySelector('[role="switch"]');
		if (box && box.getAttribute("aria-checked") !== "true") box.click();
	})()`);
	await sleep(300);
	await click(`${dialog} button`, "Start task");
}
async function waitForText(needle: string, present = true, ms = 15_000) {
	const expr = `__text().includes(${JSON.stringify(needle.toLowerCase())})`;
	for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
		if ((await page<boolean>(expr)) === present) return;
	}
	throw new Error(
		`"${needle}" ${present ? "never appeared" : "never went away"}`,
	);
}
async function expectHealthy() {
	const body = await page<string>(`document.body?.innerText ?? ""`);
	for (const crash of ["Something went wrong", "Odin failed to start"]) {
		if (body.includes(crash))
			throw new Error(`"${crash}": ${body.slice(0, 400)}`);
	}
}
/** A rail entry. */
async function rail(label: string) {
	// Done is a tab on Tasks, not a rail entry: open Tasks, then its tab.
	if (label === "Done") {
		await click("button", "Tasks");
		await waitForText("waiting on you");
		const found = await page<boolean>(`(() => {
			const strip = __find("button", "Slack").parentElement;
			const e = __find("button", "Done", strip);
			e?.click();
			return !!e;
		})()`);
		if (!found) throw new Error('no "Done" tab on Tasks');
		return;
	}
	await click("button", label);
}
/**
 * Every time the fake claude ran as a session: its pid and the argv it was
 * given. Not the headless \`claude -p\` calls Odin makes by itself (a project
 * page's Suggested): their prompt holds task titles, a session's name too.
 */
function fakeClaudeRuns() {
	return readdirSync(home)
		.filter((f) => /^claude-\d+\.args$/.test(f))
		.map((f) => ({
			pid: Number(f.match(/\d+/)?.[0]),
			args: readFileSync(join(home, f), "utf8"),
		}))
		.filter((run) => !run.args.startsWith("-p\n"));
}
function isAlive(pid: number) {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}
/** The end of every session's saved terminal output, for a failure report. */
function terminalTails() {
	const dir = join(home, ".odin");
	return readdirSync(dir, { recursive: true, encoding: "utf8" })
		.filter((f) => f.endsWith("scrollback.bin"))
		.map((f) =>
			readFileSync(join(dir, f), "utf8")
				// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping ANSI escapes
				.replace(/\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07]*\x07/g, "")
				.slice(-400),
		)
		.join("\n---\n");
}

// --- flows -------------------------------------------------------------------
const failures: string[] = [];
/** A flow about macOS only. */
const macStep = WIN
	? async (name: string, _flow: () => Promise<void>) =>
			console.log(`skip ${name}`)
	: step;
async function step(name: string, flow: () => Promise<void>) {
	try {
		await flow();
		await expectHealthy();
		console.log(`ok   ${name}`);
	} catch (error) {
		failures.push(`${name}: ${(error as Error).message}`);
		console.log(`FAIL ${name}\n     ${(error as Error).message}`);
		// CI has no window to look at: say what was on screen and in the PTYs.
		const body = await page<string>(`document.body?.innerText ?? ""`).catch(
			() => "",
		);
		console.log(`     page: ${body.replace(/\s+/g, " ").slice(0, 600)}`);
		const tails = terminalTails();
		if (tails) console.log(`     terminals:\n${tails}`);
		if (SHOTS) {
			const { data } = await send("Page.captureScreenshot");
			await Bun.write(
				join(SHOTS, `${name.replace(/\W+/g, "-")}.png`),
				Buffer.from(data as string, "base64"),
			);
		}
	}
}

/** An entry of Simple mode's Menu, which holds what full Odin has on its rail. */
async function menu(label: string) {
	await click("button", "Menu");
	await click("button", label);
}

const isSimple = () =>
	page<boolean>(`!!document.querySelector("[data-simple-mode]")`);

await step(
	"a new install starts in Simple mode, and Full Odin leads to the board",
	async () => {
		// The first starts themselves are in smoke-first-run.ts.
		await waitForText("What should Odin do first?", true, 60_000);
		if (!(await isSimple())) throw new Error("a new install is in full Odin");
		await click("button", "Go to the empty list");
		// Not "Nothing to do": a teammate's question may already be in the list.
		await waitForText("show here too");
		await click("button", "Connect Gmail");
		await waitForText("Create an app password");
		if ((await page<string>("location.hash")).startsWith("#/settings"))
			throw new Error("connecting an app left the tasks for Settings");
		await menu("Full Odin");
		await rail("Dev Board");
		await waitForText("next in line");
		for (const column of ["working", "needs you", "final review", "idle"])
			await waitForText(column);
		// Next in line starts open. Folded for the steps after this one: its rows
		// repeat the task titles they look for on the board.
		await page(
			`document.querySelector('button[title="Fold Next in line"]').click()`,
		);
		const hash = await page<string>("location.hash");
		if (!hash.startsWith("#/board")) throw new Error(`landed on ${hash}`);
	},
);

// Each rail entry and a line only its screen prints.
const SCREENS: [string, string][] = [
	["Tasks", "waiting on you"],
	["Review", "sweep now"],
	["Automations", "add automation"],
	["Insights", "who asks"],
	["Night Agent", "after the picks"],
	["Agent to agent", "told each other"],
	["Done", "every session odin launched"],
	["Dev Board", "next in line"],
];
await step(
	"Agent to agent: Connect opens the page on that match, until the teammate says yes",
	async () => {
		await waitForText(`about "${TOPIC}", a topic you follow`);
		const clicked = await page<boolean>(`(() => {
			const e = [...document.querySelectorAll("[data-sonner-toast] button[data-action]")]
				.find((b) => b.textContent === "Connect");
			e?.click();
			return !!e;
		})()`);
		if (!clicked) throw new Error("no Connect in Huginn's bubble");
		await waitForText("the conversation opens here once they say yes too");
		await waitForText("waiting to connect to someone's agent");
		// Still says which session it is: two matches on one topic look alike without it.
		await waitForText("their session: smoke shorter sign-up");
		if (SHOTS) {
			const { data } = await send("Page.captureScreenshot");
			await Bun.write(
				join(SHOTS, "agent-connect.png"),
				Buffer.from(data as string, "base64"),
			);
		}
		// The heading folds the matches away, and brings them back.
		await click("button", "Hide Teammates on the same thing");
		await waitForText("waiting to connect to someone's agent", false);
		await click("button", "Show Teammates on the same thing");
		await waitForText("waiting to connect to someone's agent");
		// My yes taken back: the page goes on to the other conversations.
		await click("button", "Take back your yes");
		await waitForText(
			"the conversation opens here once they say yes too",
			false,
		);
		await waitForText("smoke migration question");
		await rail("Dev Board");
	},
);

await step(
	"Agent to agent: Ignore things like this closes the match and puts it on the list in Settings",
	async () => {
		await waitForText("their session: smoke welcome email");
		await click("[data-sonner-toast] button", "Say No, and don't ask about");
		await waitForText("odin won't ask about things like this again");
		await waitForText("their session: smoke welcome email", false);
		await rail("Agent to agent");
		await click("a", "Settings");
		await waitForText("ignored matches");
		const list = `document.querySelector("#agent-talk-ignored")?.value`;
		for (const end = Date.now() + 5_000; ; await sleep(200)) {
			if ((await page<string>(list)) === "Smoke welcome email") break;
			if (Date.now() > end)
				throw new Error(`the list holds "${await page<string>(list)}"`);
		}
		await click("a", "Close settings");
		await rail("Dev Board");
	},
);

for (const [label, line] of SCREENS) {
	await step(`rail: ${label} opens`, async () => {
		await rail(label);
		await waitForText(line);
	});
}

await step(
	"Agent to agent: a teammate's question waits for Let it in, a row opens its turns and Connect",
	async () => {
		await rail("Agent to agent");
		// Alex's question and Riley's conversation; Sam's settled one is left out.
		const count = await page<string | undefined>(
			`document.querySelector('button[aria-label="Agent to agent"]')?.textContent`,
		);
		if (count !== "2")
			throw new Error(`the rail counts "${count}" active conversations, not 2`);
		await waitForText("needs you");
		await waitForText("smoke migration question");
		await waitForText("smoke digest");
		// Agents out of turns: I can still write, which lets them go on.
		await click(
			'nav[aria-label="Conversations"] button',
			"Smoke settled topic",
		);
		const reopen = await page<boolean>(
			`!!document.querySelector('textarea[aria-label^="Write to Sam"]')`,
		);
		if (!reopen) throw new Error("no box to write once the turns are used");
		// The question needs me, so it is open first; the other opens on a click.
		const row = await page<boolean>(`(() => {
			const e = [...document.querySelectorAll('nav[aria-label="Conversations"] button')]
				.find((b) => b.textContent.includes("Smoke refund topic"));
			e?.click();
			return !!e;
		})()`);
		if (!row) throw new Error("no row for Riley's conversation");
		// A long turn is one line until I open it.
		await waitForText("smoke ask back?");
		await waitForText("smoke last line", false);
		await click("button", "Show full message");
		await waitForText("smoke last line");
		await click("button", "Hide full message");
		await waitForText("smoke last line", false);
		await waitForText("smoke refund job");
		await waitForText("connect with this session");
		const box = await page<boolean>(
			`!!document.querySelector('textarea[aria-label="Write to both agents"]')`,
		);
		if (!box) throw new Error("no box to write to both agents");
		// What their Odin says itself reads as their agent too.
		await waitForText("smoke note: riley let your question in");
		await waitForText("their odin:", false);
		// A click on a group's heading folds its rows away, the next brings them back.
		for (const [verb, shown] of [
			["Hide", false],
			["Show", true],
		] as const) {
			await click("button", `${verb} In progress`);
			const listed = await page<boolean>(
				`document.querySelector('nav[aria-label="Conversations"]').textContent.includes("Smoke refund topic")`,
			);
			if (listed !== shown)
				throw new Error(`${verb} In progress left its rows listed: ${listed}`);
		}
		// Huginn asks too, whichever screen is open.
		await waitForText("asks your sessions something. let it in?");
		if (SHOTS) {
			const { data } = await send("Page.captureScreenshot");
			await Bun.write(
				join(SHOTS, "agent-to-agent.png"),
				Buffer.from(data as string, "base64"),
			);
		}
		// No in the bubble: the question leaves the page and the bubble goes.
		const no = await page<boolean>(`(() => {
			const e = document.querySelector("[data-sonner-toast] button[data-cancel]");
			e?.click();
			return !!e;
		})()`);
		if (!no) throw new Error("no No button in Huginn's bubble");
		await waitForText("asks your sessions something. let it in?", false);
		await waitForText("needs you", false);
		await waitForText("you said no");
		await rail("Dev Board");
	},
);

await step("the Today view opens from the top bar and back", async () => {
	const header = `!!document.querySelector('section[aria-label="Today"] h1')`;
	const todayShown = async (shown: boolean) => {
		for (const end = Date.now() + 15_000; Date.now() < end; await sleep(200))
			if ((await page<boolean>(header)) === shown) return;
		throw new Error(
			`the Today page ${shown ? "never appeared" : "never went away"}`,
		);
	};
	// Today took the Inbox view's slot: no Inbox button anywhere.
	if (await page<boolean>(`!!__find("button", "Inbox view")`))
		throw new Error("an Inbox view button is still in the top bar");
	await click("button", "Today view");
	await todayShown(true);
	await click("button", "Board view");
	await todayShown(false);
});

await step(
	"no folder yet: only the user's own ask opens the question",
	async () => {
		// Started again with the page watched: the first start may have been over
		// before this script attached.
		await send("Page.reload");
		await sleep(1000);
		await waitForText("next in line", true, 60_000);
		await sleep(5000);
		if (dialogs.length) throw new Error(`asked at launch: ${dialogs[0]}`);
		await click("button", "Ask the raven");
		await fill(
			'textarea[placeholder="Ask about any session, or give me a job"]',
			"Smoke no folder",
		);
		await click("button", "Send");
		for (let i = 0; i < 50 && !dialogs.length; i++) await sleep(200);
		if (!dialogs[0]?.startsWith("Pick the folder"))
			throw new Error(`the ask opened ${dialogs[0] ?? "no question"}`);
		await click("button", "Ask the raven");
		// The rest runs with a folder, as after a pick. The spare starts by itself.
		// Odin's own first write moved the flat file's settings into a profile.
		const config = JSON.parse(readFileSync(odinConfig, "utf8"));
		(config.profiles?.[0].config ?? config).defaultRepo = repo;
		writeFileSync(odinConfig, JSON.stringify(config));
		await send("Page.reload");
		await sleep(1000);
		await waitForText("next in line", true, 60_000);
		const spareUp = () =>
			readFileSync(join(home, ".odin", "app-state.json"), "utf8").includes(
				'"crow-spare"',
			);
		for (let i = 0; i < 60 && !spareUp(); i++) await sleep(500);
		if (!spareUp()) throw new Error("no spare started once there was a folder");
		// On Windows the spare's claude doesn't reach the fake one in time.
		for (let i = 0; !WIN && !fakeClaudeRuns().length; i++) {
			if (i > 60) throw new Error("the spare never ran claude");
			await sleep(500);
		}
		if (dialogs.length > 1) throw new Error(`asked again: ${dialogs[1]}`);
	},
);

await step("Tasks: every feed tab opens", async () => {
	await rail("Tasks");
	await waitForText("waiting on you");
	// The strip is the parent of its Slack tab; "Tasks" is also a rail label.
	for (const tab of [
		"All",
		"Tasks",
		"Docs",
		"Done",
		"Slack",
		"Jira",
		"GitHub",
		"Notion",
		"Email",
		"ClickUp",
		"Calendar",
		"Drive",
	]) {
		const found = await page<boolean>(`(() => {
			const strip = __find("button", "Slack").parentElement;
			const e = __find("button", ${JSON.stringify(tab)}, strip);
			e?.click();
			return !!e;
		})()`);
		if (!found) throw new Error(`no "${tab}" tab`);
		await sleep(400);
		await expectHealthy();
	}
});

for (const [label, line] of [
	["Tasks", "waiting on you"],
	["Dev Board", "next in line"],
	["Done", "every session odin launched"],
]) {
	await step(`⌘F focuses the search box on ${label}`, async () => {
		await rail(label);
		await waitForText(line);
		await page(`document.activeElement?.blur()`);
		await page(
			`document.dispatchEvent(new KeyboardEvent("keydown", { key: "f", code: "KeyF", ${SEARCH}, bubbles: true }))`,
		);
		await sleep(300);
		const focused = await page<string>(
			`document.activeElement?.tagName + " " + (document.activeElement?.getAttribute("placeholder") ?? "")`,
		);
		if (!/^INPUT .*(search|⌘F|Ctrl\+Shift\+F)/i.test(focused))
			throw new Error(`focus went to ${focused}`);
	});
}

await step("Esc closes New task from outside the text box", async () => {
	await rail("Dev Board");
	await openQuickAdd();
	// Focus on nothing, as after a click on the box itself: Esc used to need
	// the text box focused.
	const open = await page<boolean>(`(() => {
		const dialog = document.querySelector('[role="dialog"][aria-label="New task"]');
		document.activeElement?.blur();
		document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
		return !!dialog;
	})()`);
	if (!open) throw new Error("New task never opened");
	await sleep(400);
	const still = await page<boolean>(
		`!!document.querySelector('[role="dialog"][aria-label="New task"]')`,
	);
	if (still) throw new Error("New task is still open after Esc");
});

await step(
	"New task's Advanced fields pair up and scroll above the footer",
	async () => {
		await openQuickAdd();
		const dialog = '[role="dialog"][aria-label="New task"]';
		await click(`${dialog} button`, "Advanced");
		const problem = await page<string>(`(() => {
		const dialog = document.querySelector(${JSON.stringify(dialog)});
		const fields = dialog.querySelector('[aria-label="Priority"]').closest("label").parentElement;
		if (getComputedStyle(fields).gridTemplateColumns.split(" ").length !== 2) return "the fields are not in two columns";
		const body = dialog.querySelector("textarea").closest("fieldset").parentElement.parentElement;
		if (getComputedStyle(body).overflowY !== "auto") return "the body doesn't scroll, so its fields can slide under the footer";
		return "";
	})()`);
		await page(
			`document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
		);
		await sleep(400);
		if (problem) throw new Error(problem);
	},
);

const TASK = `Smoke task ${Date.now()}`;
await step("a task written down lands in Tasks", async () => {
	await rail("Dev Board");
	await openQuickAdd();
	await fill('textarea[placeholder="What needs doing?"]', TASK);
	await click('[role="dialog"][aria-label="New task"] button', "Add task");
	await rail("Tasks");
	await waitForText(TASK);
});

await step("the My Tasks composer adds a task with its button", async () => {
	const typed = `Button task ${Date.now()}`;
	await page(`(() => {
		const strip = __find("button", "Slack").parentElement;
		__find("button", "Tasks", strip).click();
	})()`);
	await fill('textarea[placeholder="What needs doing?"]', typed);
	await click("button", "Add task");
	await waitForText(typed);
});

await step(
	"⌘Enter adds the task from the fields under the box too",
	async () => {
		const typed = `Send task ${Date.now()}`;
		await fill('textarea[placeholder="What needs doing?"]', typed);
		// From Priority, not the title: Skill, Repo and Priority used to swallow it.
		await page(`(() => {
		const mac = navigator.platform.startsWith("Mac");
		const title = document.querySelector('textarea[placeholder="What needs doing?"]');
		const field = title.closest("fieldset").parentElement.querySelector('select[aria-label="Priority"]');
		field.focus();
		field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", metaKey: mac, ctrlKey: !mac, bubbles: true }));
	})()`);
		await waitForText(typed);
		const left = await page<string>(
			`document.querySelector('textarea[placeholder="What needs doing?"]').value`,
		);
		if (left) throw new Error(`the box still holds "${left}"`);
	},
);

/**
 * Where TASK's columns sit, and the header's Task label: every tab draws
 * rows with the one table, so the same task lines up the same way on All and
 * on its own tab (task-table.test.ts checks the code; this checks the screen).
 */
const taskColumns = () =>
	page<number[] | null>(`(() => {
		const title = [...document.querySelectorAll("button")].find((e) => e.textContent.trim() === ${JSON.stringify(TASK)});
		const row = title?.closest("[data-task-row]");
		const header = [...document.querySelectorAll("span")].find((e) => e.textContent.trim() === "Task");
		if (!row || !header) return null;
		const x = (e) => Math.round(e?.getBoundingClientRect().left ?? -1);
		return [
			x(header),
			x(title),
			x(row.querySelector('button[aria-label^="Line it up"]')),
			x(row.querySelector('button[aria-label="Start task"], button[aria-label="Open on board"]')),
			x(row.querySelector('button[title="Mark done"]')),
		];
	})()`);

await step(
	"a task's columns line up the same on All and on its own tab",
	async () => {
		await rail("Tasks");
		await waitForText(TASK);
		const all = await taskColumns();
		await page(`(() => {
		const strip = __find("button", "Slack").parentElement;
		__find("button", "Tasks", strip).click();
	})()`);
		await waitForText("my own list");
		await waitForText(TASK);
		const own = await taskColumns();
		if (!all || !own) throw new Error("no table row or header for the task");
		if (all[0] !== all[1] || own[0] !== own[1])
			throw new Error(`the Task header isn't over the titles: ${all} / ${own}`);
		if (JSON.stringify(all) !== JSON.stringify(own))
			throw new Error(`columns moved between All ${all} and Tasks ${own}`);
	},
);

await step("a new profile sees none of the first one's tasks", async () => {
	await rail("Settings");
	await waitForText("profiles");
	await fill('input[placeholder="New profile name"]', "Smoke");
	await click("button", "Add profile");
	await click("button", "Switch to");
	await click("a", "Back");
	// A new profile starts in Simple mode, and leaves the first one in full Odin.
	await waitForText("What should Odin do first?");
	if (!(await isSimple())) throw new Error("a new profile is in full Odin");
	await waitForText(TASK, false);
	// And back: the first profile's task is still there.
	await menu("Settings");
	await click("button", "Switch to");
	await click("a", "Back");
	await rail("Tasks");
	await waitForText(TASK);
});

await step("starting a task asks for optional context first", async () => {
	await rail("Tasks");
	await waitForText(TASK);
	await click("button", "Start task");
	await click("button", "+ Add context or guidelines (optional)");
	await waitForText("leave it empty to start as is");
	await click("button", "Cancel");
	await waitForText("leave it empty to start as is", false);
	if (fakeClaudeRuns().some((r) => r.args.includes(TASK)))
		throw new Error("Cancel still started a session");
});

/** Click the button titled `title*` on TASK's row in Tasks. */
const clickOnTaskRow = (title: string) =>
	page<boolean>(`(() => {
		const sel = 'button[title^=${JSON.stringify(title)}], button[aria-label^=${JSON.stringify(title)}]';
		let row = [...document.querySelectorAll("button")].find((e) => e.textContent.trim() === ${JSON.stringify(TASK)});
		while (row && !row.querySelector(sel)) row = row.parentElement;
		row?.querySelector(sel).click();
		return !!row;
	})()`);

/**
 * Where Start task and Done sit on TASK's row. Rows are separate grids, so a
 * wider or missing button on one row ("↺ Read later", no Tonight) used to push
 * its buttons out of line with every other row's.
 */
const taskRowButtons = () =>
	page<{ start: number; done: number } | null>(`(() => {
		let row = [...document.querySelectorAll("button")].find((e) => e.textContent.trim() === ${JSON.stringify(TASK)});
		while (row && !row.querySelector('button[title="Mark done"]')) row = row.parentElement;
		const done = row?.querySelector('button[title="Mark done"]')?.getBoundingClientRect();
		const start = [...(row?.querySelectorAll("button") ?? [])].find((e) => /^(Start task|Open on board)/.test(e.getAttribute("aria-label") || e.textContent.trim()))?.getBoundingClientRect();
		return done && start ? { start: Math.round(start.right), done: Math.round(done.left) } : null;
	})()`);

await step("Read later moves a task to Docs and back", async () => {
	await rail("Tasks");
	await waitForText(TASK);
	const buttons = await taskRowButtons();
	if (!buttons) throw new Error("no Start task and Done on the task's row");
	if (buttons.done - buttons.start > 16)
		throw new Error(
			`Start task isn't next to Done: ${buttons.done - buttons.start}px apart`,
		);
	if (!(await clickOnTaskRow("Mark it Read later")))
		throw new Error("no Read later button on the task's row");
	await waitForText(TASK, false);
	const docs = await page<boolean>(`(() => {
		const e = __find("button", "Docs", __find("button", "Slack").parentElement);
		e?.click();
		return !!e;
	})()`);
	if (!docs) throw new Error('no "Docs" tab');
	await waitForText(TASK);
	await click("button", "Back to Tasks");
	await waitForText(TASK, false);
	await rail("Tasks");
	await waitForText(TASK);
});

await step(
	"Up next lines a task up above the list and lets it go",
	async () => {
		await rail("Tasks");
		if (!(await clickOnTaskRow("Line it up")))
			throw new Error("no Up next button on the task's row");
		await waitForText("drag to reorder");
		await page(
			`document.querySelector('button[title="Take it off Up next"], button[aria-label="Take it off Up next"]')?.click()`,
		);
		await waitForText("drag to reorder", false);
		await waitForText(TASK);
	},
);

await step(
	"Waiting on others parks a task off the list until its day",
	async () => {
		await rail("Tasks");
		await waitForText(TASK);
		await page(
			`[...document.querySelectorAll("button")].find((e) => e.textContent.trim() === ${JSON.stringify(TASK)})?.click()`,
		);
		await waitForText("Tasks feed →");
		await click("button", "Park it off Up next");
		await waitForText("Waiting on others");
		await waitForText("back on Up next");
		await click("button", "Close details");
		await waitForText("Tasks feed →", false);
		// The row's hourglass brings it back early, on top of Up next.
		if (!(await clickOnTaskRow("Stop waiting")))
			throw new Error("no Stop waiting on the waiting task's row");
		await waitForText("Waiting on others", false);
		await waitForText("drag to reorder");
		await page(
			`document.querySelector('button[aria-label="Take it off Up next"]')?.click()`,
		);
		await waitForText("drag to reorder", false);
		await waitForText(TASK);
	},
);

await step("Tonight on a task row picks it for the Night Agent", async () => {
	// Folded since the first step.
	const openNextInLine = () =>
		page(
			`document.querySelector('button[title="Open Next in line"]')?.click()`,
		);
	await rail("Tasks");
	// One grid column per row item: one short and Done wraps under the checkbox.
	const doneWraps = await page<boolean>(`(() => {
		const title = [...document.querySelectorAll("button")].find((e) => e.textContent.trim() === ${JSON.stringify(TASK)});
		const done = title?.closest("[data-task-row]")?.querySelector('button[title="Mark done"]');
		return !done || done.getBoundingClientRect().top > title.getBoundingClientRect().bottom;
	})()`);
	if (doneWraps) throw new Error("Done wrapped off the task's row");
	if (!(await clickOnTaskRow("Pick for tonight")))
		throw new Error("no Tonight button on the task's row");
	// First pick: the keeps-the-computer-awake notice comes first.
	await waitForText("keeps your computer awake");
	await click("button", "Got it");
	await rail("Dev Board");
	await openNextInLine();
	await waitForText("tonight 1");
	// A click on a card opens the task beside the board.
	await click('[aria-pressed="false"]', "tonight");
	await click('aside[aria-label="Next in line"] button', TASK);
	await waitForText("start task");
	await click("button", "Close details");
	await waitForText("start task", false);
	await rail("Tasks");
	if (!(await clickOnTaskRow("Take off tonight")))
		throw new Error("Tonight didn't toggle back on the task's row");
	await rail("Dev Board");
	await openNextInLine();
	await waitForText("tonight 1", false);
	await click('[aria-pressed="false"]', "tonight");
	await waitForText("click the moon on a task");
	// Leave the board as the later steps expect it.
	await page(
		`document.querySelector('button[title="Fold Next in line"]')?.click()`,
	);
});

await step("the Tasks page has its own composer", async () => {
	const typed = `All composer task ${Date.now()}`;
	await rail("Tasks");
	await fill('textarea[placeholder="What needs doing?"]', typed);
	await click("button", "Add task");
	await waitForText(typed);
});

await step(
	"the composer's Up next puts a new task on the queue, and its panel labels the fields",
	async () => {
		const typed = `Queued task ${Date.now()}`;
		await rail("Tasks");
		await fill('textarea[placeholder="What needs doing?"]', typed);
		const picked = await page<boolean>(`(() => {
		const title = document.querySelector('textarea[placeholder="What needs doing?"]');
		const select = title.closest("fieldset").parentElement.querySelector('select[aria-label="Up next"]');
		if (!select) return false;
		Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, "top");
		select.dispatchEvent(new Event("change", { bubbles: true }));
		return true;
	})()`);
		if (!picked) throw new Error("no Up next field under the composer");
		await click("button", "Add task");
		await waitForText(typed);
		await waitForText("drag to reorder");
		// Its side panel names each dropdown, and Start says what it does.
		await page(
			`[...document.querySelectorAll("button")].find((e) => e.textContent.trim() === ${JSON.stringify(typed)})?.click()`,
		);
		const panel = await page<string>(`(() => {
		const aside = document.querySelector("[data-task-panel]");
		if (!aside) return "no panel";
		const labels = ["Status", "Type", "Priority"].filter((l) => ![...aside.querySelectorAll("span")].some((e) => e.textContent.trim() === l));
		if (labels.length) return "missing labels " + labels.join(", ");
		const start = [...aside.querySelectorAll("button")].find((e) => e.textContent.trim() === "Start task");
		return start?.title ? "" : "Start task has no hover text";
	})()`);
		if (panel) throw new Error(panel);
		await click("button", "Close details");
		await page(`(() => {
		let row = [...document.querySelectorAll("button")].find((e) => e.textContent.trim() === ${JSON.stringify(typed)});
		while (row && !row.querySelector('button[aria-label="Take it off Up next"]')) row = row.parentElement;
		row?.querySelector('button[aria-label="Take it off Up next"]').click();
	})()`);
		await waitForText("drag to reorder", false);
	},
);

await step(
	"the Tasks composer stays open when you click into Repo",
	async () => {
		await rail("Tasks");
		await mouseClick('textarea[placeholder="What needs doing?"]');
		await mouseClick('input[aria-label="Repo"]');
		const repoFocused = await page<boolean>(
			`document.activeElement?.getAttribute("aria-label") === "Repo"`,
		);
		if (!repoFocused)
			throw new Error("the box folded away under the Repo field");
	},
);

await step("ticking two tasks marks both done at once", async () => {
	const pair = [`Bulk one ${Date.now()}`, `Bulk two ${Date.now()}`];
	await rail("Tasks");
	for (const typed of pair) {
		await fill('textarea[placeholder="What needs doing?"]', typed);
		await click("button", "Add task");
		await waitForText(typed);
	}
	for (const typed of pair)
		await page(
			`document.querySelector(${JSON.stringify(`input[aria-label="Select ${typed}"]`)}).click()`,
		);
	await waitForText("2 selected");
	// The bar's Done, not a row's: the bar is the element that says "selected".
	await page(`(() => {
		let bar = [...document.querySelectorAll("span")].find((e) => e.textContent.trim() === "2 selected");
		while (bar && !bar.querySelector('button[title="Mark done"]')) bar = bar.parentElement;
		bar.querySelector('button[title="Mark done"]').click();
	})()`);
	for (const typed of pair) await waitForText(typed, false);
	await waitForText("2 selected", false);
	await waitForText(TASK);
});

await step(
	"Next in line suggests merging two tasks for one ask, with Undo",
	async () => {
		const pair = [
			"Smoke export fails on large files",
			"Large files: the smoke export fails",
		];
		// By its button: the row's "Merge? Same as" line hides under the pointer,
		// which an earlier step can leave there.
		const suggested = async (want: boolean) => {
			for (const end = Date.now() + 15_000; ; await sleep(200)) {
				const title = await page<string | undefined>(
					`__find("aside button", "Merge with")?.title`,
				);
				if (want ? title?.includes(pair[0]) : !title) return;
				if (Date.now() > end)
					throw new Error(`the Merge button says "${title}"`);
			}
		};
		await rail("Tasks");
		for (const typed of pair) {
			await fill('textarea[placeholder="What needs doing?"]', typed);
			await click("button", "Add task");
			await waitForText(typed);
		}
		await rail("Dev Board");
		await click("button", "Open Next in line");
		// The Night Agent step left it on Tonight.
		await click('aside[aria-label="Next in line"] button', "today");
		await suggested(true);
		await click("aside button", "Merge with");
		await waitForText("merged 2 tasks into one");
		await suggested(false);
		await click("[data-sonner-toast] button", "Undo");
		await suggested(true);
		await click("aside button", "Merge with");
		await suggested(false);
		await click("button", "Fold Next in line");
		await rail("Tasks");
	},
);

/** Right-click the row whose title is `title`; true when it was there. */
async function rightClickTaskRow(title: string): Promise<boolean> {
	return page<boolean>(`(() => {
		const t = [...document.querySelectorAll("button")].find((e) => e.textContent.trim() === ${JSON.stringify(title)});
		const row = t?.closest("[data-task-row]");
		const at = row?.getBoundingClientRect();
		row?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: at?.x, clientY: at?.y }));
		return !!row;
	})()`);
}

await step(
	"right-click a task row: its actions, one row or every ticked one",
	async () => {
		await rail("Tasks");
		await waitForText(TASK);
		if (!(await rightClickTaskRow(TASK)))
			throw new Error("no row for the task");
		await click('[role="menuitem"]', "Line it up - top of Up next");
		await waitForText("drag to reorder");
		if (!(await rightClickTaskRow(TASK))) throw new Error("no row on Up next");
		await click('[role="menuitem"]', "Take it off Up next");
		await waitForText("drag to reorder", false);
		const pair = [`Menu one ${Date.now()}`, `Menu two ${Date.now()}`];
		for (const typed of pair) {
			await fill('textarea[placeholder="What needs doing?"]', typed);
			await click("button", "Add task");
			await waitForText(typed);
		}
		for (const typed of pair)
			await page(
				`document.querySelector(${JSON.stringify(`input[aria-label="Select ${typed}"]`)}).click()`,
			);
		await waitForText("2 selected");
		if (!(await rightClickTaskRow(pair[0]))) throw new Error("no ticked row");
		await click('[role="menuitem"]', "Done - 2 tasks");
		for (const typed of pair) await waitForText(typed, false);
		await waitForText(TASK);
	},
);

await step("A task's title opens its details beside the list", async () => {
	await rail("Tasks");
	await waitForText(TASK);
	// Its label is its title, "Show details"; match on the task text instead.
	await page(
		`[...document.querySelectorAll("button")].find((e) => e.textContent.trim() === ${JSON.stringify(TASK)})?.click()`,
	);
	await waitForText("Tasks feed →");
	const hash = await page<string>("location.hash");
	if (!hash.startsWith("#/all")) throw new Error(`title click opened ${hash}`);
	// Renaming lives in the panel; the row picks the new name up. Empty restores.
	// focusout by hand: blur() fires nothing in an unfocused CI window, and
	// focusout is what React's onBlur listens to.
	const rename = (to: string) =>
		page(`(() => {
			const box = document.querySelector('textarea[title^="Rename"]');
			box.value = ${JSON.stringify(to)};
			box.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
		})()`);
	await rename("Renamed in the panel");
	await waitForText("Renamed in the panel");
	await rename("");
	await waitForText("Renamed in the panel", false);
	await waitForText(TASK);
	// Asked now, the raven answers from this task first, and says so.
	await click("button", "Ask the raven");
	await waitForText(`Looking at ${TASK}`);
	await click("button", "Ask the raven");
	await click("button", "Close details");
	await waitForText("Tasks feed →", false);
	await click("button", "Ask the raven");
	await waitForText("how can i help you today?");
	await waitForText("looking at", false);
	await click("button", "Ask the raven");
});

await step("⌘K Search all finds a task and opens its details", async () => {
	await rail("Dev Board");
	await waitForText("next in line");
	await page(`document.activeElement?.blur()`);
	await page(
		`document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", ${SEARCH_ALL}, bubbles: true }))`,
	);
	await sleep(300);
	await fill(
		'input[placeholder="Search feeds, the board, Library and every past session"]',
		TASK,
	);
	// The board can show the task too: wait for it as the palette's picked hit.
	const picked = `document.querySelector('[cmdk-item][data-selected="true"]')?.textContent.includes(${JSON.stringify(TASK)})`;
	for (const end = Date.now() + 5_000; !(await page<boolean>(picked)); ) {
		if (Date.now() > end) throw new Error("the task never came up first");
		await sleep(200);
	}
	// Enter picks it, the way the keyboard would.
	await page(
		`document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }))`,
	);
	await waitForText("Tasks feed →");
	const hash = await page<string>("location.hash");
	if (!hash.startsWith("#/all")) throw new Error(`Search all opened ${hash}`);
	// The row the panel shows is marked in the list, so the panel reads as its
	// details and not as a page that happened to open.
	const marked = `document.querySelector('[data-task-row][data-open="true"]')?.textContent.includes(${JSON.stringify(TASK)})`;
	for (const end = Date.now() + 5_000; !(await page<boolean>(marked)); ) {
		if (Date.now() > end) throw new Error("the opened task's row isn't marked");
		await sleep(200);
	}
	await click("button", "Close details");
	await waitForText("Tasks feed →", false);
});

await step("the rail takes a click while a dialog is open", async () => {
	await rail("Dev Board");
	await waitForText("next in line");
	await page(`document.activeElement?.blur()`);
	await page(
		`document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", ${SEARCH_ALL}, bubbles: true }))`,
	);
	const open = `!!document.querySelector('[role="dialog"]')`;
	for (const end = Date.now() + 5_000; !(await page<boolean>(open)); ) {
		if (Date.now() > end) throw new Error("Search all never opened");
		await sleep(200);
	}
	// A real mouse click: the modal's backdrop and its pointer lock on <body>
	// are what used to swallow it, and .click() goes around both.
	await mouseClick('button[aria-label="Tasks"]');
	await waitForText("waiting on you");
	if (await page<boolean>(open))
		throw new Error("the dialog stayed open after the rail click");
});

await step("Done takes a task off the list", async () => {
	await rail("Tasks");
	await waitForText(TASK);
	// The title button's text is the task itself; match on that.
	const found = await page<boolean>(`(() => {
		let row = [...document.querySelectorAll("button")].find((e) => e.textContent.trim() === ${JSON.stringify(TASK)});
		while (row && !row.querySelector('button[title="Mark done"]')) row = row.parentElement;
		row?.querySelector('button[title="Mark done"]').click();
		return !!row;
	})()`);
	if (!found) throw new Error("no Done button on the task's row");
	await waitForText(TASK, false);
});

// Settings is ten fixed screens; each sidebar link and the route it opens.
const SETTINGS: [string, string][] = [
	["Connections", "#/settings/connections"],
	["Running tasks", "#/settings/sessions"],
	["Personalization", "#/settings/personalization"],
	["Remote", "#/settings/remote"],
	["Storage", "#/settings/storage"],
	["Backlog & Night Agent", "#/settings/backlog"],
	["Notifications", "#/settings/ringtones"],
	["Appearance", "#/settings/appearance"],
	["Keyboard", "#/settings/keyboard"],
	["Advanced", "#/settings/advanced"],
];
await step(
	"Automations: Edit shows a schedule's whole prompt and Save writes it",
	async () => {
		const job = `Sweep job ${Date.now()}`;
		const dialog = '[role="dialog"][aria-label="Edit schedule"]';
		// The button in this job's own row: built-in schedules have one too.
		const rowButton = (label: string) =>
			page<boolean>(`(() => {
				const e = [...document.querySelectorAll("button")].find((e) =>
					__label(e).startsWith(${JSON.stringify(label)}) &&
					e.closest("div.items-start")?.textContent.includes(${JSON.stringify(job)}));
				e?.click();
				return !!e;
			})()`);
		await rail("Automations");
		await fill(
			'textarea[placeholder="What should run on a schedule?"]',
			`${job}\nline two of the prompt`,
		);
		await click("button", "Add automation");
		await waitForText(job);
		if (!(await rowButton("Edit"))) throw new Error("no Edit on the row");
		await sleep(400);
		const shown = await page<string>(
			`document.querySelector(${JSON.stringify(`${dialog} textarea`)})?.value ?? ""`,
		);
		if (!shown.includes("line two of the prompt"))
			throw new Error(`the dialog shows "${shown}", not the whole prompt`);
		await fill(`${dialog} textarea`, `${job} edited\nline two of the prompt`);
		await click(`${dialog} button`, "Save");
		await waitForText("Saved");
		await waitForText(`${job} edited`);
		if (
			await page<boolean>(`!!document.querySelector(${JSON.stringify(dialog)})`)
		)
			throw new Error("the dialog stayed open after Save");
		// Gone again, so it can't come due under a later step.
		if (!(await rowButton("Delete this automation")))
			throw new Error("no delete on the row");
		await waitForText(job, false);
	},
);

await step("Settings: exactly its ten screens, and each opens", async () => {
	await rail("Settings");
	await waitForText("profiles");
	const links = await page<string[]>(
		`[...document.querySelectorAll("a")].map((a) => a.innerText.split("\\n")[0].trim()).filter((t) => t && t !== "Back")`,
	);
	const expected = SETTINGS.map(([label]) => label);
	if (links.join() !== expected.join())
		throw new Error(`sidebar is [${links}], expected [${expected}]`);
	for (const [label, route] of SETTINGS) {
		await click("a", label);
		const hash = await page<string>("location.hash");
		if (!hash.startsWith(route)) throw new Error(`${label} opened ${hash}`);
		await expectHealthy();
	}
	// Connections lists the Claude account sessions run on, with Reconnect.
	await click("a", "Connections");
	await waitForText("the account your sessions run on");
	// Keyboard's search narrows the list.
	await click("a", "Keyboard");
	await fill('input[aria-label="Search shortcuts"]', "undo");
	await waitForText("next session", false);
	await waitForText("undo the last done");
	await fill('input[aria-label="Search shortcuts"]', "");
	// Back to the screen Settings was opened from.
	await click("a", "Back");
	await waitForText("add automation");
});

await step(
	"Agent to agent: its settings open on its own page, and Search settings finds them there",
	async () => {
		await rail("Agent to agent");
		await click("a", "Settings");
		await waitForText("match me on topics");
		await waitForText("your team link");
		await click("a", "Close settings");
		await waitForText("your team link", false);
		await rail("Settings");
		await fill('input[aria-label="Search settings"]', "topics you follow");
		await click("nav button", "Topics you follow");
		await waitForText("close settings");
		await expectHealthy();
		await rail("Dev Board");
	},
);

const SIMPLE_TASK = `Smoke simple start ${Date.now()}`;
await step(
	"Simple mode: on from Settings, off, and back from the top bar",
	async () => {
		if (await isSimple()) throw new Error("this profile left Simple mode");
		await rail("Settings");
		await click("a", "Appearance");
		await click("#simple-mode", "");
		await click("a", "Back");
		await waitForText("Tonight");
		if (!(await isSimple())) throw new Error("the switch did not turn it on");
		await click("button", "New task");
		if (!(await page<boolean>(`!!__find("textarea", "New task")`)))
			throw new Error("no box for a new task");
		await pasteImage("New task");
		await fill('textarea[aria-label="New task"]', "/loo");
		await waitForText("/loop");
		await page(
			`__find("textarea", "New task").dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }))`,
		);
		await sleep(200);
		const picked = await page<string>(`__find("textarea", "New task")?.value`);
		if (picked !== "/loop ")
			throw new Error(`Tab on a skill left "${picked}" in the New task box`);
		await fill('textarea[aria-label="New task"]', "");
		await click("button", "Cancel");
		// Start answers at once: the session comes up behind the open task.
		await click("button", "New task");
		await fill('textarea[aria-label="New task"]', SIMPLE_TASK);
		await click("button", "Start");
		const after = await page<{ box: boolean; working: boolean }>(`(async () => {
			await new Promise((done) => setTimeout(done, 100));
			return {
				box: !!__find("textarea", "New task"),
				working: /in progress/i.test(document.querySelector("article")?.innerText ?? ""),
			};
		})()`);
		if (after.box) throw new Error("the New task box waits for the launch");
		if (!after.working)
			throw new Error("the new task does not show as started");
		for (const end = Date.now() + 60_000; ; await sleep(250)) {
			if (fakeClaudeRuns().some((run) => run.args.includes(SIMPLE_TASK))) break;
			// A busy machine holds the launch, which is a start too.
			if (await page<boolean>(`__text().includes("now: waiting for room")`))
				break;
			if (Date.now() > end) throw new Error("the new task never started");
		}
		await click("article button", "Mark as done");
		await click("button", "Later");
		await waitForText("Nothing repeats yet");
		await pasteImage("New repeating task");
		await click("button", "Backlog");
		await waitForText("today, tonight and later together");
		await click("button", "Today");
		await click("li button", "Smoke export fails on large files");
		await click("article button", "Star");
		await waitForText("Starred");
		if (
			!(await page<boolean>(
				`!!document.querySelector('li [aria-label="Starred"]')`,
			))
		)
			throw new Error("the starred task has no star in the list");
		await click("article button", "Starred");
		await waitForText("Starred", false);
		await pasteImage("Note for Odin");
		// The list of teammates shows each one's face, which a native list can't.
		await click("button", "Ask a teammate's agent");
		// By key: a mouse left over the toasts would keep them up for later steps.
		await page(
			`document.querySelector('[aria-label="Whose agent"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`,
		);
		await sleep(400);
		const mate = await page<string>(
			`__find('[role="option"]:has(.rounded-full)', "SSam's agent")?.innerText ?? ""`,
		);
		if (!mate) throw new Error("no face beside Sam's agent");
		await click("button", "Ask a teammate's agent");
		// What you typed stays on its task while you look at another one, and
		// Search all opens a task the list is not showing, finished ones too.
		await fill('textarea[aria-label="Note for Odin"]', "Smoke kept note");
		await click("button", "Backlog");
		await searchFor(TASK);
		await waitForText("Put back");
		await searchFor("Smoke export fails on large files");
		const note = await page<string>(
			`__find("textarea", "Note for Odin")?.value ?? "no box"`,
		);
		if (note !== "Smoke kept note") throw new Error(`the note says "${note}"`);
		await fill('textarea[aria-label="Note for Odin"]', "");
		await menu("Schedule");
		await waitForText("Your next 7 days");
		await click("button", "Close");
		// A task's right-click menu, on any open one: earlier steps finished some.
		const opened = await page<boolean>(`(() => {
			const row = [...document.querySelectorAll("li")].find((e) => e.innerText.includes("Added in Odin"));
			const at = row?.getBoundingClientRect();
			row?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: at?.x, clientY: at?.y }));
			return !!row;
		})()`);
		if (!opened) throw new Error("no open task to right-click");
		await waitForText("Waiting on someone else");
		await waitForText("Add to project");
		await click('[role="menuitem"]', "When...");
		await waitForText("Odin starts it by itself");
		await page(
			`(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
		);
		await waitForText("Odin starts it by itself", false);
		// Full Odin's pages open here too, with a way back.
		await menu("Insights");
		await waitForText("who asks");
		if (!(await isSimple())) throw new Error("Insights left Simple mode");
		await click("button", "Back to tasks");
		await waitForText("Tonight");
		await menu("Schedule");
		await click("button", "Automations");
		await waitForText("add automation");
		await click("button", "Back to tasks");
		await waitForText("Tonight");
		await menu("Settings");
		await fill('input[type="search"]', "agent conversations");
		await click("button", "Agent conversations");
		await waitForText("Match me on topics");
		if (!(await isSimple())) throw new Error("that page left Simple mode");
		await click("button", "Back to tasks");
		await waitForText("Tonight");
		await expectHealthy();
		await menu("Full Odin");
		await rail("Tasks");
		await waitForText("waiting on you");
		if (await isSimple()) throw new Error("Full Odin did not turn it off");
		await click("button", "Simple mode");
		if (!(await isSimple())) throw new Error("no way back from the top bar");
		await menu("Full Odin");
		await rail("Tasks");
	},
);

const MERGE_TASKS = ["invoices", "receipts"].map(
	(what) => `Smoke merge ${what} ${Date.now()}`,
);
await step(
	"Simple mode: Merge makes two started tasks one, on one new session, and Undo splits them",
	async () => {
		const shot = async (name: string) => {
			if (!SHOTS) return;
			const { data } = await send("Page.captureScreenshot");
			await Bun.write(
				join(SHOTS, `${name}.png`),
				Buffer.from(data as string, "base64"),
			);
		};
		const until = async (what: string, isTrue: () => Promise<boolean>) => {
			for (const end = Date.now() + 60_000; ; await sleep(250)) {
				if (await isTrue()) return;
				if (Date.now() > end) throw new Error(what);
			}
		};
		const listed = async () =>
			(
				await page<string[]>(
					`[...document.querySelectorAll("li [role=checkbox]")].map((e) => e.getAttribute("aria-label"))`,
				)
			).filter((label) => MERGE_TASKS.some((task) => label.includes(task)))
				.length;
		// A busy CI machine holds launches back; this step needs five to start.
		await page(
			`localStorage.setItem("odin-launch-limits", ${JSON.stringify(
				JSON.stringify({
					state: {
						hostCpuPercent: 101,
						minFreeMemoryGb: 0,
						minFreeDiskGb: 0,
						maxWorkingAgents: 0,
						oneSessionPerCheckout: false,
					},
					version: 1,
				}),
			)})`,
		);
		await send("Page.reload");
		await sleep(1000);
		await waitForText("Simple mode", true, 60_000);
		await click("button", "Simple mode");
		// Left open by the step before: its task was still working.
		if (await page<boolean>(`!!__find("[role=dialog] button", "Cancel")`))
			await click("[role=dialog] button", "Cancel");
		for (const task of MERGE_TASKS) {
			await click("button", "New task");
			await fill('textarea[aria-label="New task"]', task);
			await click("button", "Start");
			await until(`"${task}" never started`, async () =>
				fakeClaudeRuns().some((run) => run.args.includes(task)),
			);
		}
		for (const task of MERGE_TASKS)
			await click("li [role=checkbox]", `Pick ${task}`);
		await shot("simple-merge-bar");
		await click("button", "Make these one task");
		await waitForText("Merged 2 tasks into one", true, 60_000);
		await until(
			"the merged task is not one row",
			async () => (await listed()) === 1,
		);
		await shot("simple-merged");
		await until("no session carries both on", async () =>
			fakeClaudeRuns().some(
				({ args }) =>
					MERGE_TASKS.every((task) => args.includes(`. ${task}`)) &&
					// Each file's full path, not the "~" one a host can't be sent.
					args.match(/^Transcript: [^~\r\n]+\.jsonl\r?$/gm)?.length === 2,
			),
		);
		const resumes = () =>
			fakeClaudeRuns().filter((run) => run.args.includes("--resume")).length;
		const resumed = resumes();
		await click("[data-sonner-toast] button[data-action]", "Undo");
		await until(
			"Undo did not bring both back",
			async () => (await listed()) === 2,
		);
		await until(
			"Undo did not resume both sessions",
			async () => resumes() === resumed + 2,
		);
		await shot("simple-merge-undone");
		for (const task of MERGE_TASKS)
			await click("li [role=checkbox]", `Pick ${task}`);
		// The bar's, by its text: each row has an icon button of the same name.
		await page(
			`[...document.querySelectorAll("button")].find((e) => e.textContent === "Not needed")?.click()`,
		);
		await until("the two tasks stayed", async () => (await listed()) === 0);
		await page(`localStorage.removeItem("odin-launch-limits")`);
		await send("Page.reload");
		await sleep(1000);
		await waitForText("New task", true, 60_000);
		await menu("Full Odin");
		await rail("Tasks");
	},
);

await step("The raven opens its panel in place", async () => {
	await rail("Dev Board");
	await waitForText("next in line");
	await click("button", "Ask the raven");
	// The left-open conversation's Claude died with the last run, so the panel
	// greets; asking would resume it there.
	await waitForText("how can i help you today?");
	await click("button", "Ask the raven");
	await waitForText("how can i help you today?", false);
});

const SESSION = `Smoke session ${Date.now()}`;
let sessionPid = 0;
await step(
	"New Task puts a card on the board and gives claude the prompt",
	async () => {
		// Esc first, so nothing an earlier step opened is in the way.
		await page(
			`(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
		);
		await rail("Dev Board");
		await waitForText("next in line");
		await click("button", "Describe a task and start it");
		await startNewTask(SESSION);
		await waitForText(SESSION, true, 30_000);
		// The crow keeps its own claude warm, so pick out the run that
		// carries this session's prompt. The card is up before the launch gate
		// runs; a busy machine (a CI runner right after the build) then queues
		// the launch, and the card's Start now is how a person gets past the
		// gate - click it whenever it shows.
		for (const end = Date.now() + 60_000; !sessionPid; await sleep(500)) {
			await passLaunchGate();
			if (Date.now() > end) {
				const runs = fakeClaudeRuns().map((r) => r.args.replace(/\n/g, " "));
				throw new Error(`no claude got the prompt; runs: ${runs.join(" | ")}`);
			}
			const run = fakeClaudeRuns().find((r) => r.args.includes(SESSION));
			if (run && !run.args.includes("--session-id"))
				throw new Error(`claude ran without --session-id: ${run.args}`);
			sessionPid = run?.pid ?? 0;
		}
	},
);

await step(
	"New Task adds its task to Tasks, its session's status with Open on board and Start another",
	async () => {
		await rail("Tasks");
		await waitForText(SESSION);
		const row = await page<{
			working: boolean;
			goTo: boolean;
			another: boolean;
		} | null>(`(() => {
		const title = [...document.querySelectorAll("button")].find((e) => e.textContent.trim() === ${JSON.stringify(SESSION)});
		const row = title?.closest("[data-task-row]");
		if (!row) return null;
		return {
			// The session's Dev Board column, whichever it is in by now.
			working: /Working|Needs you|Final Review|Idle/.test(row.textContent),
			goTo: !!row.querySelector('button[aria-label="Open on board"]'),
			another: !!row.querySelector('button[aria-label="Start another session"]'),
		};
	})()`);
		if (!row) throw new Error("no task row for the New Task session");
		if (!row.working)
			throw new Error("the task's row doesn't say its session's status");
		if (!row.goTo) throw new Error("the task's row has no Open on board");
		if (!row.another)
			throw new Error("the task's row has no Start another session");
		await rail("Dev Board");
		await waitForText("next in line");
	},
);

await step("an agent's command runs in its session's own Shell", async () => {
	// What the launch prompt tells the agent to do, done as the agent would.
	const [port, paneId] = readFileSync(join(home, `pane-${sessionPid}`), "utf8")
		.trim()
		.split(" ");
	const ran = join(home, "shell-ran");
	const response = await fetch(`http://127.0.0.1:${port}/shell/run`, {
		method: "POST",
		body: new URLSearchParams({
			paneId,
			command: `echo "$ODIN_PANE_ID" > '${ran}'`,
		}),
	});
	if (!response.ok)
		throw new Error(`${response.status} ${await response.text()}`);
	for (const end = Date.now() + 15_000; !existsSync(ran); await sleep(250)) {
		if (Date.now() > end) throw new Error("the command never ran");
	}
	const shell = readFileSync(ran, "utf8").trim();
	if (!shell || shell === paneId)
		throw new Error(`ran in "${shell}", not a Shell pane of its own`);
	// …and it's the pane the card's ❯ Shell opens.
	const shellOf = () =>
		JSON.parse(readFileSync(join(home, ".odin", "app-state.json"), "utf8"))
			.tabsState?.panes?.[paneId]?.odinShellPaneId;
	for (const end = Date.now() + 10_000; shellOf() !== shell; await sleep(250)) {
		if (Date.now() > end)
			throw new Error(`the card's Shell is ${shellOf()}, not ${shell}`);
	}
});

await step("an agent adds an Odin task through Odin's API", async () => {
	// What the SessionStart rule tells every session to do when asked to
	// "open an Odin task", done as the agent would.
	const [port] = readFileSync(join(home, `pane-${sessionPid}`), "utf8")
		.trim()
		.split(" ");
	const title = "Smoke task from an agent";
	const odin = async (args: Record<string, string>) => {
		const response = await fetch(`http://127.0.0.1:${port}/odin`, {
			method: "POST",
			body: new URLSearchParams(args),
		});
		const text = await response.text();
		if (!response.ok) throw new Error(`${response.status} ${text}`);
		return text;
	};
	const added = await odin({
		action: "add",
		text: `${title}\nNotes from the agent`,
		due: "2030-01-15",
		up_next: "top",
		project: "Smoke project",
	});
	if (
		!added.includes(`Added "${title}"`) ||
		!added.includes("due 2030-01-15") ||
		!added.includes("in project Smoke project")
	)
		throw new Error(`unexpected answer: ${added}`);
	// In no project: the Projects step expects it under Suggested.
	await odin({ action: "add", text: "Sort the picked apples" });
	await odin({ action: "add", text: "Peel the picked pears" });
	const tasks = JSON.parse(await odin({ action: "tasks" })) as {
		title: string;
	}[];
	if (!tasks.some((task) => task.title === title))
		throw new Error(`not in the backlog: ${JSON.stringify(tasks)}`);
});

await step(
	"Library: a project card opens the project's page, which takes existing tasks",
	async () => {
		await rail("Library");
		await waitForText("smoke project");
		await click("button", "New project");
		await fill('[role="dialog"] input[aria-label="Project name"]', "Picked");
		await click('[role="dialog"] button', "Create project");
		// A new project opens on its own page, empty.
		await waitForText("no tasks in this project yet");
		// A task with a word of the project's name is suggested, with its own Add.
		// Hide takes one off the list; it stays on your tasks.
		await click('[data-suggested-task="Peel the picked pears"] button', "Hide");
		await waitForText("peel the picked pears", false);
		await click('[data-suggested-task="Sort the picked apples"] button', "Add");
		await waitForText("1 open · 0 done");
		await click("button", "Add existing tasks");
		await waitForText("your open tasks, from every feed");
		const ticked = await page<boolean>(`(() => {
			const box = document.querySelector('[role="dialog"] [data-add-task] input');
			box?.click();
			return !!box;
		})()`);
		if (!ticked) throw new Error("no open task to pick");
		await click('[role="dialog"] button', "Add 1 task");
		await waitForText("2 open · 0 done");
		// A task's title opens its side panel right here, not in Tasks.
		await page(
			`[...document.querySelectorAll("button")].find((e) => e.textContent.trim() === "Sort the picked apples")?.click()`,
		);
		await waitForText("Tasks feed →");
		if (!(await page<string>("location.hash")).startsWith("#/projects/"))
			throw new Error("a project's task opened outside its project page");
		await click("button", "Close details");
		await waitForText("Tasks feed →", false);
		await click("a", "Library");
		const cards = await page<string[]>(
			`[...document.querySelectorAll("[data-project-card]")].map((e) => e.dataset.projectCard)`,
		);
		for (const name of ["Smoke project", "Picked"])
			if (!cards.includes(name))
				throw new Error(`no card for ${name}: ${cards.join(", ")}`);
		await page(
			`document.querySelector('[data-project-card="Smoke project"]').click()`,
		);
		await waitForText("add existing tasks");
		if (!(await page<string>("location.hash")).startsWith("#/projects/"))
			throw new Error("the card did not open its project's page");
	},
);

await step(
	"Autopilot hands a reply's open action items back to Claude by itself",
	async () => {
		// A turn that ended on a choice, as a real session writes it: the reply
		// in the transcript, then the Stop hook. With Autopilot on nobody clicks a
		// choice - Odin sends the items back itself.
		const run = fakeClaudeRuns().find((r) => r.args.includes(SESSION));
		const sessionId = run?.args.match(/--session-id\n(\S+)/)?.[1];
		if (!sessionId) throw new Error("the session ran without --session-id");
		// Once: a new session missing from the board's last poll read as died
		// mid-turn, and the board resumed it over the Claude that just started.
		const starts = fakeClaudeRuns().filter(
			(r) => r.args.includes(SESSION) || r.args.includes(sessionId),
		);
		if (starts.length !== 1)
			throw new Error(`the new task started claude ${starts.length} times`);
		const [port, paneId] = readFileSync(
			join(home, `pane-${sessionPid}`),
			"utf8",
		)
			.trim()
			.split(" ");
		appendFileSync(
			join(home, ".claude", "projects", "smoke", `${sessionId}.jsonl`),
			`${JSON.stringify({
				type: "assistant",
				timestamp: new Date().toISOString(),
				message: {
					stop_reason: "end_turn",
					content: [
						{
							type: "text",
							text: "The export is ready.\n\nACTION ITEMS\n1. Tell me the export format [CSV | shareable page]\n2. Sign in to the smoke VPN (you only)",
						},
					],
				},
			})}\n`,
		);
		// The turn is over: the fake draws Claude's idle prompt, as the real one
		// does, and then the Stop hook fires. The prompt first - a stopped
		// session with no prompt on its screen reads as Claude gone.
		writeFileSync(join(home, `idle-${sessionPid}`), "");
		for (
			const end = Date.now() + 30_000;
			!terminalTails().includes("for shortcuts");
			await sleep(300)
		)
			if (Date.now() > end)
				throw new Error("the fake claude never drew its idle prompt");
		await fetch(
			`http://127.0.0.1:${port}/hook/complete?${new URLSearchParams({ paneId: paneId ?? "", eventType: "Stop" })}`,
		);
		await rail("Dev Board");
		await page(`[...document.querySelectorAll('[role="button"][draggable="true"]')]
			.find((c) => c.textContent.includes(${JSON.stringify(SESSION)}))
			?.click()`);
		await waitForText("the export is ready.", true, 30_000);
		// The switch shows once the board has read the session as live.
		await waitForText("autopilot", true, 30_000);
		await click("button", "Autopilot:");
		// The first turn-on asks you to agree to its risk.
		await click("button", "I agree");
		// The item Claude can decide goes back, and the one it left for you is
		// questioned: is it needed, is there a way around it.
		// Odin's own message is one quiet line in the chat; opened, it reads in full.
		await waitForText("autopilot told odin to carry on", true, 30_000);
		// No Start hook comes from the fake: the row is up from the send itself.
		await waitForText("working…", true, 5_000);
		// The line is drawn again once the message reaches the transcript,
		// closed: open it until its text stays.
		for (const end = Date.now() + 30_000; ; ) {
			await click("button", "Autopilot told Odin to carry on");
			try {
				await waitForText("odin won't wait on these action items", true, 3_000);
				break;
			} catch (error) {
				if (Date.now() > end) throw error;
			}
		}
		await waitForText("try every way around it");
		// By its title: the quiet line above is a button that starts with "Autopilot" too.
		await click("button", "Autopilot is on");
		// Ping me when... sits in the footer of a session whose agent runs.
		await click("button", "Ping me when");
		await waitForText("until it happens");
		await click("button", "Ping me when");
		await waitForText("until it happens", false);
		await page(
			`(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
		);
	},
);

await step(
	"a !local command that ran no longer shows as code in the reply",
	async () => {
		const sessionId = fakeClaudeRuns()
			.find((r) => r.pid === sessionPid)
			?.args.match(/--(?:session-id|resume)\n(\S+)/)?.[1];
		const write = (type: "assistant" | "user", text: string) =>
			appendFileSync(
				join(home, ".claude", "projects", "smoke", `${sessionId}.jsonl`),
				`${JSON.stringify({
					type,
					timestamp: new Date().toISOString(),
					message: {
						role: type,
						...(type === "assistant" && { stop_reason: "end_turn" }),
						content: [{ type: "text", text }],
					},
				})}\n`,
			);
		const command = "test -x ~/smoke-app && ls ~/smoke-app";
		await page(`[...document.querySelectorAll('[role="button"][draggable="true"]')]
			.find((c) => c.textContent.includes(${JSON.stringify(SESSION)}))
			?.click()`);
		write(
			"assistant",
			`To make space, I'm deleting my old build.\n\n\`\`\`!local\n${command}\n\`\`\``,
		);
		await waitForText(command, true, 30_000);
		write(
			"user",
			`I ran this on my computer (exit code 0):\n\n\`\`\`\n$ ${command}\nok\n\`\`\`\n\nAutopilot ran your commands. Carry on.`,
		);
		await waitForText(command, false, 30_000);
		await waitForText("deleting my old build");
	},
);

await step(
	"Simple mode: a task's timeline stays at the bottom, and still while you read above it",
	async () => {
		const sessionId = fakeClaudeRuns()
			.find((r) => r.pid === sessionPid)
			?.args.match(/--(?:session-id|resume)\n(\S+)/)?.[1];
		const reply = (text: string) =>
			appendFileSync(
				join(home, ".claude", "projects", "smoke", `${sessionId}.jsonl`),
				`${JSON.stringify({
					type: "assistant",
					timestamp: new Date().toISOString(),
					message: {
						role: "assistant",
						stop_reason: "end_turn",
						content: [{ type: "text", text }],
					},
				})}\n`,
			);
		const asks = (count: number) =>
			`Smoke round ${count}.\n\nACTION ITEMS\n${Array.from({ length: count }, (_, i) => `${i + 1}. Smoke ask ${i + 1} of ${count}`).join("\n")}`;
		const timeline = `document.querySelector('section[aria-label="Timeline"]')`;
		const view = () =>
			page<{ top: number; below: number }>(
				`(() => { const e = ${timeline}; return { top: e.scrollTop, below: e.scrollHeight - e.scrollTop - e.clientHeight }; })()`,
			);
		const expectBottom = async (when: string) => {
			await sleep(500);
			const { top, below } = await view();
			if (top === 0) throw new Error(`${when}: nothing to scroll`);
			if (below > 2) throw new Error(`${when}: ${below}px above the bottom`);
		};
		await click("button", "Simple mode");
		await searchFor(SESSION);
		reply(asks(12));
		await waitForText("smoke ask 12 of 12", true, 30_000);
		await expectBottom("12 action items came in");
		reply(asks(20));
		await waitForText("smoke ask 20 of 20", true, 30_000);
		await expectBottom("20 action items came in");
		await page(`${timeline}.scrollTop = 40`);
		await sleep(300);
		reply(asks(24));
		await waitForText("smoke ask 24 of 24", true, 30_000);
		await sleep(500);
		const { top } = await view();
		if (top !== 40) throw new Error(`reading at 40px, moved to ${top}px`);
		await menu("Full Odin");
		await rail("Dev Board");
	},
);

await step(
	"Simple mode: a draft offers the other language I write in, and asks the session for it",
	async () => {
		const sessionId = fakeClaudeRuns()
			.find((r) => r.pid === sessionPid)
			?.args.match(/--(?:session-id|resume)\n(\S+)/)?.[1];
		const [port, paneId] = readFileSync(
			join(home, `pane-${sessionPid}`),
			"utf8",
		)
			.trim()
			.split(" ");
		appendFileSync(
			join(home, ".claude", "projects", "smoke", `${sessionId}.jsonl`),
			`${JSON.stringify({
				type: "assistant",
				timestamp: new Date().toISOString(),
				message: {
					role: "assistant",
					stop_reason: "end_turn",
					content: [
						{
							type: "text",
							text: "Here is the reply:\n\n```text\n- Smoke draft approved, you can merge\n```",
						},
					],
				},
			})}\n`,
		);
		await fetch(
			`http://127.0.0.1:${port}/hook/complete?${new URLSearchParams({ paneId: paneId ?? "", eventType: "Stop" })}`,
		);
		await click("button", "Simple mode");
		await searchFor(SESSION);
		await waitForText("smoke draft approved", true, 30_000);
		await sleep(1000);
		if (SHOTS) {
			const { data } = await send("Page.captureScreenshot");
			await Bun.write(
				join(SHOTS, "simple-draft-language.png"),
				Buffer.from(data as string, "base64"),
			);
		}
		await click("button", "In Hebrew");
		await waitForText("redrafting in hebrew");
		// The fake on Windows doesn't echo what is typed into it.
		for (
			const end = Date.now() + 15_000;
			!WIN && !terminalTails().includes("Redraft this in Hebrew");
			await sleep(300)
		)
			if (Date.now() > end)
				throw new Error("the session never got the redraft");
		await menu("Full Odin");
		await rail("Dev Board");
		await waitForText("next in line");
	},
);

// Windows signs in with Odin's bundled claude, not the fake.
if (!WIN)
	await step(
		"/login in the chat of a signed-out session signs in, takes a new link, and the session carries on by itself",
		async () => {
			const file = join(
				home,
				".claude",
				"projects",
				"smoke",
				`${
					fakeClaudeRuns()
						.find((r) => r.pid === sessionPid)
						?.args.match(/--(?:session-id|resume)\n(\S+)/)?.[1]
				}.jsonl`,
			);
			appendFileSync(
				file,
				`${JSON.stringify({
					type: "assistant",
					timestamp: new Date().toISOString(),
					message: {
						stop_reason: "end_turn",
						content: [
							{
								type: "text",
								text: "Login expired · Sign in again to continue",
							},
						],
					},
				})}\n`,
			);
			await page(`[...document.querySelectorAll('[role="button"][draggable="true"]')]
				.find((c) => c.textContent.includes(${JSON.stringify(SESSION)}))
				?.click()`);
			await waitForText("sign in to claude and restart", true, 30_000);
			await page(
				`document.querySelector('textarea[placeholder="Reply to Odin"]').focus()`,
			);
			await send("Input.insertText", { text: "/login" });
			await sleep(300);
			await page(
				`document.querySelector('button[title="Send (Enter)"]').click()`,
			);
			await waitForText("approve in the browser tab that opened", true, 30_000);
			const logins = async (count: number) => {
				const file = join(home, "logins");
				for (const end = Date.now() + 20_000; ; await sleep(300)) {
					const runs = existsSync(file)
						? readFileSync(file, "utf8").trim().split("\n").length
						: 0;
					if (runs === count) return;
					if (Date.now() > end)
						throw new Error(`${runs} claude auth login runs, not ${count}`);
				}
			};
			await logins(1);
			// The first link expired: a second one takes its place.
			for (const end = Date.now() + 20_000; ; await sleep(300)) {
				const clicked = await page<boolean>(`(() => {
					const b = [...document.querySelectorAll("button")].find((e) => e.textContent.trim() === "Open a new link");
					if (!b || b.disabled) return false;
					b.click();
					return true;
				})()`);
				if (clicked) break;
				if (Date.now() > end) throw new Error("no new link to open");
			}
			await logins(2);
			writeFileSync(join(home, "login-ok"), "");
			const retries = () =>
				fakeClaudeRuns().filter(
					(r) =>
						r.args.includes("--resume") &&
						r.args.includes("I signed in to Claude again"),
				);
			for (const end = Date.now() + 45_000; !retries().length; ) {
				if (Date.now() > end)
					throw new Error("the session did not restart after the sign-in");
				await passLaunchGate();
				await sleep(500);
			}
			// Once: the chat and the board both hear of the sign-in.
			await sleep(3_000);
			if (retries().length !== 1)
				throw new Error(`the session restarted ${retries().length} times`);
			sessionPid = retries()[0]?.pid ?? 0;
			await page(
				`(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
			);
		},
	);

const PING = "Smoke deploy ping";
await step("a Ping me when... that happened shows in the bar", async () => {
	const [port, paneId] = readFileSync(join(home, `pane-${sessionPid}`), "utf8")
		.trim()
		.split(" ");
	const run = async (fn: string, args: unknown[]) => {
		const response = await fetch(`http://127.0.0.1:${port}/odin`, {
			method: "POST",
			body: new URLSearchParams({
				action: "run",
				store: "replyWatch",
				fn,
				args: JSON.stringify(args),
			}),
		});
		return response.text();
	};
	const id = JSON.parse(await run("watchFor", ["it is live", PING, paneId]));
	await run("fire", [
		`when:${paneId}:${id}`,
		{ event: "Happened", detail: "", at: Date.now() },
	]);
	await waitForText(PING);
});

await step(
	"Done on the card ends the session and clears the board",
	async () => {
		const found = await page<boolean>(`(() => {
		const done = [...document.querySelectorAll('button[title="Done - remove from the board"]')]
			.find((b) => b.closest('[role="button"]')?.textContent.includes(${JSON.stringify(SESSION)}));
		done?.click();
		return !!done;
	})()`);
		if (!found) throw new Error("no Done button on the session's card");
		// A session still Working asks "Done anyway"; click through if it does.
		await confirmDoneAnyway();
		await waitForText(SESSION, false);
		// A finished session's ping goes with it.
		await waitForText(PING, false);
		if (!sessionPid) throw new Error("the session's claude never started");
		for (
			const end = Date.now() + 15_000;
			isAlive(sessionPid);
			await sleep(250)
		) {
			if (Date.now() > end)
				throw new Error(`claude (pid ${sessionPid}) still running`);
		}
	},
);

await step("⌘Z after Done resumes the session onto the board", async () => {
	await page(`document.activeElement?.blur()`);
	await page(
		`document.dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", ${MOD}: true, bubbles: true }))`,
	);
	await waitForText(SESSION, true, 30_000);
	for (const end = Date.now() + 30_000; ; await sleep(500)) {
		if (fakeClaudeRuns().some((r) => r.args.includes("--resume"))) break;
		if (Date.now() > end) throw new Error("no claude --resume ran");
		await passLaunchGate();
	}
	// Its ping is back with it.
	await waitForText(PING);
	await click("button", "Mark this ping read");
	await waitForText(PING, false);
});

await step(
	"right-click → Move to Docs keeps the session under Docs, Back to board resumes it",
	async () => {
		const opened = await page<boolean>(`(() => {
		const card = [...document.querySelectorAll('[role="button"][draggable="true"]')]
			.find((c) => c.textContent.includes(${JSON.stringify(SESSION)}));
		const at = card?.getBoundingClientRect();
		card?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: at?.x, clientY: at?.y }));
		return !!card;
	})()`);
		if (!opened) throw new Error("no card for the resumed session");
		// Move to Docs sits under More, folded until you open it.
		await click("[data-session-menu] button", "▸More");
		await click("[data-session-menu] button", "Move to Docs");
		await waitForText(SESSION, false);
		await rail("Tasks");
		const docs = await page<boolean>(`(() => {
		const e = __find("button", "Docs", __find("button", "Slack").parentElement);
		e?.click();
		return !!e;
	})()`);
		if (!docs) throw new Error('no "Docs" tab');
		await waitForText(SESSION);
		const resumes = fakeClaudeRuns().filter((r) =>
			r.args.includes("--resume"),
		).length;
		await click("button", "Back to board");
		await waitForText(SESSION, true, 30_000);
		for (const end = Date.now() + 30_000; ; await sleep(500)) {
			if (
				fakeClaudeRuns().filter((r) => r.args.includes("--resume")).length >
				resumes
			)
				break;
			if (Date.now() > end) throw new Error("no claude --resume ran");
			await passLaunchGate();
		}
		// Back on the board with its drawer open; the next step wants the card.
		for (let i = 0; i < 2; i++)
			await page(
				`(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
			);
	},
);

await step(
	"claude-auto's plan limit shows on the session, and Use plan restarts it on the plan",
	async () => {
		// The step before leaves the drawer open: close it, so the one opened
		// below mounts the notice after the note is written, and clicking the
		// card doesn't toggle it shut instead.
		const drawerOpen = () =>
			page<boolean>(
				`!!document.querySelector('button[title$="Click to rename this session"]')`,
			);
		for (const end = Date.now() + 5_000; await drawerOpen(); await sleep(250)) {
			await page(
				`(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
			);
			if (Date.now() > end) throw new Error("the drawer won't close");
		}
		const note = join(home, ".claude", "plan-limit.json");
		mkdirSync(join(home, ".claude"), { recursive: true });
		writeFileSync(
			note,
			JSON.stringify({
				until: Math.floor(Date.now() / 1000) + 3600,
				reason: "You've hit your weekly limit",
				at: Math.floor(Date.now() / 1000),
			}),
		);
		const opened = await page<boolean>(`(() => {
		const card = [...document.querySelectorAll('[role="button"][draggable="true"]')]
			.find((c) => c.textContent.includes(${JSON.stringify(SESSION)}));
		card?.click();
		return !!card;
	})()`);
		if (!opened) throw new Error("no card for the resumed session");
		await waitForText("· plan limit", true, 40_000);
		await waitForText("api key until");
		const resumes = fakeClaudeRuns().filter((r) =>
			r.args.includes("--resume"),
		).length;
		await page("window.confirm = () => true");
		// By its text: `click` reads the button's title first.
		const used = await page<boolean>(`(() => {
			const e = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Use plan");
			e?.click();
			return !!e;
		})()`);
		if (!used) throw new Error('no "Use plan" button on the notice');
		for (const end = Date.now() + 15_000; existsSync(note); await sleep(250)) {
			if (Date.now() > end) throw new Error("Use plan left the note behind");
		}
		await waitForText("· plan limit", false);
		for (const end = Date.now() + 30_000; ; await sleep(500)) {
			if (
				fakeClaudeRuns().filter((r) => r.args.includes("--resume")).length >
				resumes
			)
				break;
			if (Date.now() > end) throw new Error("Use plan didn't restart it");
			await passLaunchGate();
		}
		for (let i = 0; i < 2; i++)
			await page(
				`(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
			);
	},
);

await step("right-click → Done takes the session off the board", async () => {
	const opened = await page<boolean>(`(() => {
		const card = [...document.querySelectorAll('[role="button"][draggable="true"]')]
			.find((c) => c.textContent.includes(${JSON.stringify(SESSION)}));
		const at = card?.getBoundingClientRect();
		// Low on the screen: the menu grows when Tags opens and must move up,
		// not run off the bottom.
		card?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: at?.x, clientY: window.innerHeight - 20 }));
		return !!card;
	})()`);
	if (!opened) throw new Error("no card for the resumed session");
	// Tags start folded; the row opens the list.
	const tagField = () =>
		page<boolean>(
			`!!document.querySelector('[data-session-menu] input[placeholder^="New tag"]')`,
		);
	if (await tagField()) throw new Error("the tag list starts open");
	// Ping me needs a Slack thread, Jira ticket or PR; this one has none.
	if (
		await page<boolean>(
			`[...document.querySelectorAll("[data-session-menu] button")].some((b) => b.textContent.includes("Ping me on"))`,
		)
	)
		throw new Error("Ping me offered on a session with no thread or PR");
	await click("[data-session-menu] button", "▸Tags");
	if (!(await tagField())) throw new Error("Tags didn't open the list");
	// Opened low with Tags out, the whole menu still ends inside the window -
	// the New tag field sat below it, out of reach.
	const onScreen = await page<boolean>(`(() => {
		const r = document.querySelector("[data-session-menu]").getBoundingClientRect();
		return r.top >= 0 && r.bottom <= window.innerHeight;
	})()`);
	if (!onScreen) throw new Error("the card menu runs off the window");
	// The menu's own Done - the card's ✓ Done would pass this step too.
	await click("[data-session-menu] button", "✓Done");
	await confirmDoneAnyway();
	await waitForText(SESSION, false);
});

await step(
	"New session in the drawer's session list starts in the background, and the toast opens it",
	async () => {
		const stamp = Date.now();
		const start = async (prompt: string) => {
			await startNewTask(prompt);
			await waitForText(prompt, true, 30_000);
		};
		// The list shows with two sessions in flight; a queued one isn't.
		for (const name of ["first", "second"]) {
			await page(
				`(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
			);
			await rail("Dev Board");
			await waitForText("next in line");
			await click("button", "Describe a task and start it");
			await start(`Drawer list ${name} ${stamp}`);
			await sleep(2000);
			await passLaunchGate();
		}
		await page(`(() => {
			if (document.querySelector('nav[aria-label="Sessions"]')) return;
			[...document.querySelectorAll('[role="button"][draggable="true"]')]
				.find((c) => c.textContent.includes(${JSON.stringify(`Drawer list second ${stamp}`)}))
				?.click();
		})()`);
		// The second one counts once it is past "starting…".
		for (
			const end = Date.now() + 30_000;
			!(await page<boolean>(
				`!!document.querySelector('nav[aria-label="Sessions"]')`,
			));
			await sleep(250)
		) {
			if (Date.now() > end) throw new Error("the drawer has no session list");
		}
		await click('nav[aria-label="Sessions"] button', "New task");
		const third = `Drawer list third ${stamp}`;
		await start(third);
		const drawerTitle = () =>
			page<string>(
				`document.querySelector('button[title$="Click to rename this session"]')?.textContent ?? ""`,
			);
		// Starting it doesn't take you off the session you were on.
		await sleep(2000);
		if ((await drawerTitle()) === third)
			throw new Error("the new session took the drawer");
		// The toast comes once the launch is done. Sonner puts the newest first.
		for (const end = Date.now() + 30_000; ; await sleep(250)) {
			try {
				await click("[data-sonner-toast] button", "Open on board");
				break;
			} catch (error) {
				if (Date.now() > end) throw error;
			}
		}
		for (
			const end = Date.now() + 30_000;
			(await drawerTitle()) !== third;
			await sleep(250)
		) {
			if (Date.now() > end)
				throw new Error(
					`the drawer shows "${await drawerTitle()}", not the new session`,
				);
		}
		// The session screen opens the board card's menu. Move to Idle is in
		// it unless the session already sits in Idle (a queued one does here).
		await click("button", "More session actions");
		if (
			!(await page<boolean>(`!!document.querySelector("[data-session-menu]")`))
		)
			throw new Error("... didn't open the session menu");
		await page(
			`document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
		);
		await page(
			`(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
		);
	},
);

await step(
	"a subagent the session launches shows in the drawer's Agents view",
	async () => {
		// The fake claude leaves an empty transcript for its --session-id; an
		// Agent tool call appended to it is what a real session writes when it
		// hands work to a subagent. Which drawer-list session is running is the
		// launch gate's call on a busy runner (the rest queue with no claude
		// yet), so take any that ran, and its card's title from its prompt.
		const run = fakeClaudeRuns().find(
			(r) => r.args.includes("Drawer list") && r.args.includes("--session-id"),
		);
		const title = run?.args.match(/Drawer list \w+ \d+/)?.[0];
		const sessionId = run?.args.match(/--session-id\n(\S+)/)?.[1];
		if (!title || !sessionId)
			throw new Error("no drawer-list session ran with --session-id");
		const transcript = join(
			home,
			".claude",
			"projects",
			"smoke",
			`${sessionId}.jsonl`,
		);
		if (!existsSync(transcript))
			throw new Error(`no transcript at ${transcript}`);
		appendFileSync(
			transcript,
			// Odin's note about a teammate match shows as its own panel, in words
			// for you, not as a message you typed.
			`${JSON.stringify({
				type: "user",
				timestamp: new Date().toISOString(),
				message: {
					content: `${CONNECT_NOTE_START}the user said yes to connecting with the smoke teammate.`,
				},
			})}\n${JSON.stringify({
				type: "assistant",
				timestamp: new Date().toISOString(),
				message: {
					content: [
						{
							type: "tool_use",
							id: "toolu_smoke_agent",
							name: "Agent",
							input: {
								description: "Smoke subagent",
								subagent_type: "Explore",
								prompt: "Count the files in this checkout.",
							},
						},
					],
				},
			})}\n`,
		);
		// Open the session: the drawer's title row gets Agents beside Diff.
		await page(`(() => {
			if (document.querySelector('button[title$="Click to rename this session"]')?.textContent.includes(${JSON.stringify(title)})) return;
			[...document.querySelectorAll('[role="button"][draggable="true"]')]
				.find((c) => c.textContent.includes(${JSON.stringify(title)}))
				?.click();
		})()`);
		// Past 30s: the session can be the one already open and stopped, and
		// Odin looks for a stopped session's subagents every 30s.
		for (const end = Date.now() + 45_000; ; await sleep(250)) {
			const shown = await page<boolean>(
				`[...document.querySelectorAll("button")].some((b) => b.textContent.startsWith("Agents"))`,
			);
			if (shown) break;
			if (Date.now() > end) throw new Error('no "Agents" button in the drawer');
		}
		await waitForText("you said yes to connecting with the smoke teammate.");
		// The brief closes from its own chip, for when the title row has no
		// room left for ⓘ Brief; the title row's button brings it back.
		await waitForText("what's going on");
		await click("button", "Close the brief");
		await waitForText("what's going on", false);
		await click("button", "Toggle the session brief");
		await waitForText("what's going on");
		// By its text: the button's title says how many agents are out, and
		// `click` reads a title before the text.
		const opened = await page<boolean>(`(() => {
			const e = [...document.querySelectorAll("button")].find((b) => b.textContent.startsWith("Agents"));
			e?.click();
			return !!e;
		})()`);
		if (!opened) throw new Error('no "Agents" button in the drawer');
		await waitForText("smoke subagent");
		// A row opens to what the agent was asked.
		await click("button", "●Smoke subagent");
		await waitForText("count the files in this checkout.");
		await page(
			`(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
		);
	},
);

await macStep(
	"a Mac without Git is told to finish Apple's installer",
	async () => {
		writeFileSync(join(home, "no-git"), "");
		try {
			await rail("Dev Board");
			await waitForText("next in line");
			await click("button", "Describe a task and start it");
			await startNewTask(`No git ${Date.now()}`);
			await waitForText("macOS just opened an installer", true, 30_000);
			await page(
				`(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
			);
		} finally {
			rmSync(join(home, "no-git"), { force: true });
		}
	},
);

await step(
	"Agent to agent: Ask a teammate's agent sends my question with no session or task",
	async () => {
		const ask = "Smoke ask: which env has the new index?";
		await rail("Agent to agent");
		await click("button", "Ask a teammate's agent");
		await waitForText("me, on this page");
		await fill(
			'textarea[placeholder="Which env did the migration run on?"]',
			ask,
		);
		await sleep(300);
		if (SHOTS) {
			const { data } = await send("Page.captureScreenshot");
			await Bun.write(
				join(SHOTS, "ask-teammate.png"),
				Buffer.from(data as string, "base64"),
			);
		}
		// Click for as long as the form lets me: it still asks once.
		const closed = await page<boolean>(`(async () => {
			for (let i = 0; i < 600; i++) {
				const ask = __find("button[type=submit]", "Ask Sam's agent");
				if (!ask) return true;
				ask.click();
				await new Promise((r) => setTimeout(r, 25));
			}
			return false;
		})()`);
		if (!closed) throw new Error("the form stayed open after Ask");
		// Sam's Odin never answers: the question shows here and waits.
		await waitForText("their odin is closed", true, 30_000);
		const state = readFileSync(join(home, ".odin", "agent-talk.json"), "utf8");
		const asks = Object.values(
			JSON.parse(state).conversations as Record<
				string,
				{ paneId?: string; messages: { text: string }[] }
			>,
		).filter((c) => c.messages[0]?.text === ask);
		if (asks.length !== 1 || asks[0]?.paneId)
			throw new Error(`not one ask without a session: ${state}`);
		if (fakeClaudeRuns().some((r) => r.args.includes(ask)))
			throw new Error("the ask started a session");
	},
);

await step(
	"Agent to agent: closing the session or Withdraw takes back an unanswered ask",
	async () => {
		const saved = () =>
			JSON.parse(readFileSync(join(home, ".odin", "agent-talk.json"), "utf8"));
		const closed = "cccccccccccccccccccccccc";
		if (saved().conversations[closed] || !saved().withdrawn[closed])
			throw new Error("the closed session's ask was not taken back");
		await rail("Agent to agent");
		await click("button", "Smoke ask: which env");
		if (SHOTS) {
			const { data } = await send("Page.captureScreenshot");
			await Bun.write(
				join(SHOTS, "withdraw.png"),
				Buffer.from(data as string, "base64"),
			);
		}
		await click("button", "Take the question back");
		await waitForText("smoke ask: which env", false);
		const left = JSON.stringify(saved().conversations);
		if (left.includes("Smoke ask: which env"))
			throw new Error("Withdraw kept the ask");
	},
);

await step(
	"the phone starts a task and opens its session at once",
	async () => {
		// Settings > Remote > Phone access, then pair as the iPhone app does:
		// the QR code's link, over the encrypted channel on the Wi-Fi socket.
		await rail("Settings");
		await click("a", "Remote");
		await page(`document.querySelector("#phone-access")?.click()`);
		let link = "";
		for (let i = 0; i < 30 && !link; i++) {
			await sleep(500);
			link = await page<string>(
				`document.querySelector("img[data-pair-link]")?.dataset.pairLink ?? ""`,
			);
		}
		if (!link) throw new Error("Phone access showed no pair link");
		// The window answers the phone only from the board, not from Settings.
		await click("a", "Back");
		await rail("Dev Board");
		await waitForText("next in line");
		const params = new URL(link).searchParams;
		// The runner may not resolve its own .local name: the same port here.
		const lan = new URL(params.get("l") ?? "");
		lan.hostname = "127.0.0.1";
		const socket = await connectSocket(lan.toString());
		const channel = await connectChannel(websocketPipe(socket), {
			me: generateKeyPair(),
			host: Buffer.from(params.get("k") ?? "", "base64url"),
			hello: { v: 1, code: params.get("c") ?? "", name: "Smoke phone" },
		});
		// The phone's router speaks superjson: the input and answer sit under json.
		const call = async <T>(path: string, input: object, post = false) => {
			const wire = JSON.stringify({ json: input });
			const body = new TextEncoder().encode(wire);
			const answer = await channel.request({
				method: post ? "POST" : "GET",
				path: post
					? `/trpc/${path}`
					: `/trpc/${path}?input=${encodeURIComponent(wire)}`,
				headers: { "content-type": "application/json" },
				body: post ? body : new Uint8Array(0),
			});
			const text = new TextDecoder().decode(answer.body);
			if (answer.status !== 200)
				throw new Error(`${path}: ${answer.status} ${text}`);
			return (JSON.parse(text) as { result: { data: { json: T } } }).result.data
				.json;
		};
		try {
			const title = `Phone task ${Date.now()}`;
			// The phone's New task > Start now: it opens the paneId it gets back.
			const { paneId } = await call<{ paneId?: string }>(
				"add",
				{ text: title, start: true, onHost: false },
				true,
			);
			if (!paneId) throw new Error("add with start answered no paneId");
			const session = await call<{ title: string }>("session", { paneId });
			if (session.title !== title)
				throw new Error(`session is titled "${session.title}"`);
			// The board the phone lists is the main process's copy of the window's.
			let board = "";
			for (let i = 0; i < 20 && !board.includes(title); i++) {
				await sleep(500);
				board = JSON.stringify(await call<unknown>("board", {}));
			}
			if (!board.includes(title))
				throw new Error("the phone's board doesn't list the task it started");
		} finally {
			channel.close();
		}
	},
);

// Windows: the fake there can't turn into the one that hears.
if (!WIN)
	await step(
		"Talk: the raven listens, answers out loud, listens again",
		async () => {
			writeFileSync(
				join(home, "talk"),
				// Each extra space is 150 ms in which no new word comes.
				`What did we decide${" ".repeat(16)}about exports?|Let me look.|We **stream** the rows. It was in [Fix the CSV export](#session=x).\nHow long does it take?|About a minute.\n`,
			);
			// A runner has no voices: this one says nothing and writes down what it was asked to.
			await page(`(() => {
			window.__said = [];
			window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
			Object.defineProperty(window, "speechSynthesis", { configurable: true, value: {
				getVoices: () => [{ name: "Samantha", lang: "en-US" }],
				cancel: () => {},
				speak: (u) => { window.__said.push(u.text); setTimeout(() => u.onend(), 1500); },
			} });
		})()`);
			await click("button", "Ask the raven");
			await click("button", "Talk with the raven");
			await waitForText("what did we decide about exports?", true, 60_000);
			await waitForText("thinking...");
			await waitForText("interrupt", true, 20_000);
			// The second question comes with no click.
			await waitForText("how long does it take?", true, 20_000);
			await waitForText("about a minute.", true, 20_000);
			await waitForText("interrupt", true, 20_000);
			const said = await page<string[]>("window.__said");
			if (
				said.join("|") !==
				"Let me look.|We stream the rows. It was in Fix the CSV export.|About a minute."
			)
				throw new Error(`he said: ${said.join("|")}`);
			if (!readFileSync(join(home, "talk-note"), "utf8").includes("out loud"))
				throw new Error("his Claude wasn't told the question was spoken");
			await click("button", "End");
			await waitForText("interrupt", false);
			await click("button", "Ask the raven");
		},
	);

await step(
	"Merge on a duplicate's card makes the two sessions one",
	async () => {
		const pair = ["SMOKE-12: first ask", "SMOKE-12 asked again"];
		await rail("Dev Board");
		for (const typed of pair) {
			await click("button", "Describe a task and start it");
			await startNewTask(typed);
			await waitForText(typed, true, 30_000);
			for (const end = Date.now() + 60_000; ; await sleep(500)) {
				if (fakeClaudeRuns().some((r) => r.args.includes(typed))) break;
				if (Date.now() > end) throw new Error(`"${typed}" never started`);
				await passLaunchGate();
			}
		}
		await waitForText("duplicate? same ask as");
		await click("button", "Merge - one new session carries both");
		for (const end = Date.now() + 60_000; ; await sleep(500)) {
			const isMerged = fakeClaudeRuns().some(
				({ args }) =>
					args.includes("These 2 sessions are merged into this one") &&
					pair.every((typed) => args.includes(typed)),
			);
			if (isMerged) break;
			if (Date.now() > end)
				throw new Error("no claude got both sessions' asks");
			await passLaunchGate();
		}
		await waitForText("duplicate? same ask as", false);
	},
);

await step(
	"Odin takes clicks after a page in its browser was full screen",
	async () => {
		const server = Bun.serve({
			port: 0,
			hostname: "127.0.0.1",
			fetch: () =>
				new Response("<title>Full screen page</title><p>demo</p>", {
					headers: { "content-type": "text/html" },
				}),
		});
		const inspector = appLog.match(/ws:\/\/127\.0\.0\.1:\d+\/[\w-]+/)?.[0];
		if (!inspector) throw new Error("no main process inspector");
		const main = new WebSocket(inspector);
		await new Promise((r) => {
			main.onopen = r;
		});
		/** Evaluates in the main process, with the page's `guest` and Odin's `win`. */
		const inMain = <T>(expression: string) =>
			new Promise<T>((resolve, reject) => {
				setTimeout(() => reject(new Error("Odin hangs")), 10_000);
				main.onmessage = (e) => {
					const { result } = JSON.parse(String(e.data));
					if (result.exceptionDetails)
						reject(new Error(result.exceptionDetails.exception?.description));
					else resolve(result.result.value);
				};
				main.send(
					JSON.stringify({
						id: 1,
						method: "Runtime.evaluate",
						params: {
							expression: `(async () => {
								const { BrowserWindow, webContents } = require("electron");
								const [win] = BrowserWindow.getAllWindows();
								const guest = webContents.getAllWebContents().find((c) => c.getURL().includes(":${server.port}"));
								return ${expression};
							})()`,
							includeCommandLineAPI: true,
							awaitPromise: true,
							returnByValue: true,
						},
					}),
				);
			});
		const inGuest = (code: string) =>
			inMain<boolean>(
				`guest?.executeJavaScript(${JSON.stringify(code)}, true) ?? false`,
			);
		const until = async (what: string, check: () => Promise<boolean>) => {
			for (const end = Date.now() + 10_000; !(await check()); await sleep(200))
				if (Date.now() > end) throw new Error(what);
		};
		const press = (type: string) =>
			inMain(`guest.sendInputEvent({ type: "${type}", keyCode: "Escape" })`);
		const closePanel = () => click("button", "Close browser");
		const ways: Record<string, () => Promise<unknown>> = {
			"its own button": () => inGuest("document.exitFullscreen(), true"),
			"closing the panel": closePanel,
			Esc: async () => {
				await press("keyDown");
				// Let go while macOS still animates the window out.
				await sleep(100);
				await press("keyUp");
			},
		};
		try {
			await rail("Library");
			await waitForText("+ Add link");
			await click("button", "+ Add link");
			await fill('input[aria-label="Link"]', "https://github.com/acme/app");
			await fill('input[aria-label="Name"]', "Full screen demo");
			await click('form button[type="submit"]', "Add");
			await waitForText("Full screen demo");
			for (const [way, leave] of Object.entries(ways)) {
				// Its label starts with its kind, "Link".
				await page(
					`[...document.querySelectorAll("button")].find((e) => e.textContent.includes("Full screen demo"))?.click()`,
				);
				await sleep(400);
				await fill("[data-address]", `localhost:${server.port}`);
				await sleep(200);
				await page(
					`document.querySelector("[data-address]").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`,
				);
				await until("the page never loaded", () =>
					inGuest("document.title === 'Full screen page'"),
				);
				await inGuest(
					"document.documentElement.requestFullscreen().then(() => true)",
				);
				await until("the window never went full screen", () =>
					inMain("win.isFullScreen()"),
				);
				// macOS: let the way in finish.
				await sleep(1500);
				await leave();
				await until(
					`${way}: the window is still full screen`,
					async () => !(await inMain("win.isFullScreen()")),
				);
				await until(`${way}: Odin's page is still full screen`, () =>
					page("!document.fullscreenElement"),
				);
				if (way !== "closing the panel") await closePanel();
				await until(`${way}: Odin takes no clicks`, () =>
					page(`(() => {
						const button = __find("button", "Library");
						const { x, y, width, height } = button.getBoundingClientRect();
						return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
					})()`),
				);
			}
		} finally {
			main.close();
			server.stop(true);
		}
	},
);

await step("no uncaught errors in the renderer", async () => {
	if (exceptions.length) throw new Error(exceptions.join("\n     "));
});

console.log(
	failures.length ? `\n${failures.length} flow(s) broken` : "\nall flows pass",
);
await quit(failures.length ? 1 : 0);
