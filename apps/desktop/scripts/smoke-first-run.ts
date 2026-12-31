/**
 * Smoke test for a new user's first start, against the BUILT app. Each flow is
 * a computer of its own: a throwaway home, booted the way smoke.ts does it.
 *
 *   bun run compile:app && bun run scripts/smoke-first-run.ts [part of a flow's name]
 *
 * SMOKE_SHOTS_DIR=<dir> saves a screenshot of each screen it stops at.
 */
import { spawn } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import electronBinary from "electron";

const WIN = process.platform === "win32";
const SHOTS = process.env.SMOKE_SHOTS_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Claude Code's stand-in. Signed in once $HOME/login-ok exists; `auth login`
 * waits for that file. A session writes the folder it runs in and its argv to
 * $HOME/ran-<pid>, then stays alive. With $HOME/transcript it files that as its
 * conversation and stops; `-p` answers with $HOME/brief. With $HOME/asks-first
 * it asks a question of its own first, as the real one does before it writes a
 * transcript.
 */
const CLAUDE = `#!/bin/sh
if [ "$1 $2" = "auth status" ]; then
	[ -e "$HOME/login-ok" ] && echo '{"loggedIn":true}' || echo '{"loggedIn":false}'
	exit 0
fi
if [ "$1 $2" = "auth login" ]; then
	printf "If the browser didn't open, visit:\\nhttps://claude.example.com/login\\nPaste code here if prompted > "
	i=0; while [ $i -lt 120 ]; do [ -e "$HOME/login-ok" ] && exit 0; sleep 1; i=$((i+1)); done
	exit 1
fi
[ "$1" = -p ] && { cat "$HOME/brief" 2>/dev/null; exit 0; }
{ pwd; printf '%s\\n' "$@"; } > "$HOME/.ran-$$"
mv "$HOME/.ran-$$" "$HOME/ran-$$"
for a; do
	if [ "$prev" = --session-id ] && [ -e "$HOME/transcript" ]; then
		mkdir -p "$HOME/.claude/projects/smoke"
		cp "$HOME/transcript" "$HOME/.claude/projects/smoke/$a.jsonl"
		curl -s "http://127.0.0.1:$ODIN_PORT/hook/complete?paneId=$ODIN_PANE_ID&eventType=Stop" >/dev/null
	fi
	prev=$a
done
if [ -e "$HOME/asks-first" ]; then
	printf ' Allow external CLAUDE.md file imports?\\n\\n ❯ No, disable external imports\\n   Yes, allow external imports\\n\\n Enter to confirm · Esc to cancel\\n'
else
	echo "fake claude is working"
fi
i=0; while [ $i -lt 600 ]; do sleep 1; i=$((i+1)); done
`;
/** What Apple's stub does on a Mac without the Command Line Tools. */
const GIT = `#!/bin/sh
if [ -e "$HOME/no-git" ]; then echo "xcode-select: note: No developer tools were found." >&2; exit 1; fi
exec /usr/bin/git "$@"
`;

type CdpResult = {
	result?: { value?: unknown };
	exceptionDetails?: { text: string };
	data?: string;
};

class Computer {
	// Short root: Darwin caps a unix socket path at 104 bytes.
	// Real path: a session's folder must not sit behind a link, as /tmp does on
	// a Mac.
	home = realpathSync(
		mkdtempSync(join(WIN ? tmpdir() : "/tmp", "odin-first-")),
	);
	log = "";
	private vars: Record<string, string | undefined>;
	private app?: ReturnType<typeof spawn>;
	private send?: (method: string, params?: object) => Promise<CdpResult>;

	constructor(private name: string) {
		const { home } = this;
		const vars: Record<string, string | undefined> = {
			...process.env,
			HOME: home,
			USERPROFILE: home,
			TEMP: home,
			TMP: home,
			TMPDIR: home,
			ODIN_HOME_DIR: join(home, ".odin"),
			NODE_ENV: "production",
			ODIN_SMOKE: "1",
		};
		// The first would boot Electron as plain node; the rest point at the real
		// computer's config, folders and sign-in.
		for (const key of [
			"ELECTRON_RUN_AS_NODE",
			"ODIN_CONFIG_PATH",
			"ZDOTDIR",
			"DAN_DEFAULT_REPO",
			"CLAUDE_CONFIG_DIR",
		])
			delete vars[key];
		mkdirSync(join(home, "bin"));
		writeFileSync(join(home, "bin", "claude"), CLAUDE, { mode: 0o755 });
		if (!WIN) writeFileSync(join(home, "bin", "git"), GIT, { mode: 0o755 });
		// Windows names it Path, and two keys would leave the child either one.
		const path =
			Object.keys(vars).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
		vars[path] = `${join(home, "bin")}${delimiter}${vars[path]}`;
		for (const profile of [".zprofile", ".bash_profile"])
			writeFileSync(join(home, profile), 'export PATH="$HOME/bin:$PATH"\n');
		this.vars = vars;
	}

	/** A checkout with a commit of today. */
	addRepo() {
		const repo = join(this.home, "dev", "web-app");
		mkdirSync(repo, { recursive: true });
		writeFileSync(
			join(this.home, ".gitconfig"),
			"[user]\n\tname = Odin Smoke\n\temail = smoke@example.com\n",
		);
		for (const args of [
			["init", "-q", "-b", "main"],
			["commit", "-q", "--allow-empty", "-m", "init"],
		])
			Bun.spawnSync(["git", "-C", repo, ...args], { env: { ...this.vars } });
	}
	/** A Claude Code conversation in that checkout, from outside Odin. */
	addConversation(id: string, firstMessage: string) {
		const cwd = join(this.home, "dev", "web-app");
		const dir = join(this.home, ".claude", "projects", "web-app");
		mkdirSync(dir, { recursive: true });
		const said = (type: string, content: string) =>
			JSON.stringify({
				type,
				sessionId: id,
				cwd,
				uuid: crypto.randomUUID(),
				timestamp: new Date().toISOString(),
				message: { role: type, content },
			});
		writeFileSync(
			join(dir, `${id}.jsonl`),
			`${said("user", firstMessage)}\n${said("assistant", "On it.")}\n`,
		);
	}
	/** What a session was asked and says, and the brief written about it. */
	answerWith(asked: string, says: string, brief: string) {
		const said = (type: string, content: unknown) =>
			JSON.stringify({
				type,
				promptSource: "typed",
				timestamp: new Date().toISOString(),
				message: { role: type, content },
			});
		writeFileSync(
			join(this.home, "transcript"),
			`${said("user", asked)}\n${said("assistant", [{ type: "text", text: says }])}\n`,
		);
		writeFileSync(join(this.home, "brief"), `${brief}\n`);
	}
	touch(file: "login-ok" | "no-git" | "asks-first") {
		writeFileSync(join(this.home, file), "");
	}

	async boot() {
		const portFile = join(this.home, "chromium", "DevToolsActivePort");
		rmSync(portFile, { force: true });
		const app = spawn(
			electronBinary as unknown as string,
			[
				join(import.meta.dir, ".."),
				"--remote-debugging-port=0",
				`--user-data-dir=${join(this.home, "chromium")}`,
			],
			{ env: this.vars, stdio: ["ignore", "pipe", "pipe"] },
		);
		this.app = app;
		for (const stream of [app.stdout, app.stderr])
			stream?.on("data", (chunk) => {
				this.log += chunk;
			});
		let url: string | undefined;
		for (let i = 0; i < 120 && !url; i++) {
			await sleep(500);
			const port =
				existsSync(portFile) && readFileSync(portFile, "utf8").split("\n")[0];
			if (!port) continue;
			const targets = (await fetch(`http://127.0.0.1:${port}/json/list`)
				.then((r) => r.json())
				.catch(() => [])) as {
				type: string;
				url: string;
				webSocketDebuggerUrl?: string;
			}[];
			url = targets.find(
				(t) => t.type === "page" && t.url.includes("index.html"),
			)?.webSocketDebuggerUrl;
		}
		if (!url) throw new Error("no renderer page came up");
		const ws = new WebSocket(url);
		const pending = new Map<number, (result: CdpResult) => void>();
		let nextId = 1;
		const send = (method: string, params: object = {}) =>
			new Promise<CdpResult>((resolve) => {
				const id = nextId++;
				pending.set(id, resolve);
				ws.send(JSON.stringify({ id, method, params }));
			});
		ws.onmessage = (event) => {
			const message = JSON.parse(String(event.data));
			// Nobody is there to answer a dialog, and an open one stops the page.
			if (message.method === "Page.javascriptDialogOpening")
				void send("Page.handleJavaScriptDialog", { accept: false });
			pending.get(message.id)?.(message.result ?? {});
			pending.delete(message.id);
		};
		await new Promise((r) => {
			ws.onopen = r;
		});
		this.send = send;
		await send("Page.enable");
		await send("Runtime.enable");
	}
	/** Quit, not kill: Chromium writes localStorage on the way out. */
	async quit() {
		void this.send?.("Browser.close");
		await this.exited(8000);
		this.app?.kill("SIGKILL");
	}
	private exited = (ms: number) =>
		Promise.race([
			new Promise((r) =>
				this.app?.exitCode === null ? this.app.once("exit", r) : r(null),
			),
			sleep(ms),
		]);
	async destroy() {
		this.app?.kill("SIGTERM");
		await this.exited(5000);
		// The daemons outlive the app; nothing else holds or names this home.
		if (WIN)
			Bun.spawnSync([
				"powershell",
				"-NoProfile",
				"-Command",
				`Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${this.home}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`,
			]);
		else {
			const holders = Bun.spawnSync(["lsof", "-t", "+D", this.home]);
			for (const pid of holders.stdout.toString().split("\n").filter(Boolean))
				try {
					process.kill(Number(pid), "SIGKILL");
				} catch {}
			Bun.spawnSync(["pkill", "-9", "-f", this.home]);
		}
		// Windows can still hold a file open for a moment after the kill.
		try {
			rmSync(this.home, { recursive: true, force: true });
		} catch {}
	}

	async page<T>(expression: string): Promise<T> {
		const answer = await this.send?.("Runtime.evaluate", {
			expression,
			returnByValue: true,
			awaitPromise: true,
		});
		if (answer?.exceptionDetails) throw new Error(answer.exceptionDetails.text);
		return answer?.result?.value as T;
	}
	text = async () =>
		((await this.page<string>(`document.body?.innerText`)) ?? "").toLowerCase();
	async sees(needle: string, ms = 20_000) {
		for (const end = Date.now() + ms; Date.now() < end; await sleep(200))
			if ((await this.text()).includes(needle.toLowerCase())) return;
		throw new Error(`"${needle}" never appeared`);
	}
	async seesNot(needle: string) {
		if ((await this.text()).includes(needle.toLowerCase()))
			throw new Error(`"${needle}" is on screen`);
	}
	async passConnect() {
		await this.sees(CONNECT, 60_000);
		const isOn = `[...document.querySelectorAll("button:enabled")].some((e) => e.textContent === "Continue")`;
		for (let i = 0; i < 40 && !(await this.page(isOn)); i++) await sleep(250);
		await this.click("Continue");
	}
	/** As a finished GitHub sign-in leaves it: a login, here with no token. */
	connectGithub() {
		const file = join(this.home, ".config", "odin.json");
		const config = JSON.parse(readFileSync(file, "utf8"));
		const active = config.profiles?.find(
			(each: { id: string }) => each.id === config.activeProfileId,
		);
		if (active) active.config = { ...active.config, githubLogin: "smoke" };
		else config.githubLogin = "smoke";
		writeFileSync(file, JSON.stringify(config));
	}
	async click(label: string) {
		const pressed = await this.page<boolean>(`(() => {
			const button = [...document.querySelectorAll("button:enabled")]
				.find((e) => e.textContent.trim().startsWith(${JSON.stringify(label)}));
			button?.click();
			return !!button;
		})()`);
		if (!pressed) throw new Error(`no button "${label}" to press`);
		await sleep(400);
	}
	/** By its accessible name, where several buttons read the same. */
	async press(name: string) {
		const pressed = await this.page<boolean>(`(() => {
			const button = document.querySelector('button[aria-label="${name}"]');
			button?.click();
			return !!button;
		})()`);
		if (!pressed) throw new Error(`no button named "${name}" to press`);
		await sleep(400);
	}
	async write(text: string) {
		await this.page(`(() => {
			const box = document.querySelector('textarea[aria-label="Task"]');
			Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(box, ${JSON.stringify(text)});
			box.dispatchEvent(new Event("input", { bubbles: true }));
		})()`);
		await sleep(200);
	}
	async shoot(screen: string) {
		if (!SHOTS) return;
		const shot = await this.send?.("Page.captureScreenshot");
		writeFileSync(
			join(SHOTS, `first-start ${this.name} ${screen}.png`.replace(/ /g, "-")),
			Buffer.from(shot?.data ?? "", "base64"),
		);
	}
	/** The session that was given `task`: its pid, folder and argv. */
	findSession(task: string) {
		for (const file of readdirSync(this.home)) {
			if (!file.startsWith("ran-")) continue;
			const ran = readFileSync(join(this.home, file), "utf8");
			if (ran.includes(task))
				return {
					pid: Number(file.slice(4)),
					cwd: ran.split("\n")[0] ?? "",
					args: ran,
				};
		}
	}
	async session(task: string, ms = 30_000) {
		for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) {
			const session = this.findSession(task);
			if (session) return session;
			// The launch gate queues a session while the computer is busy, as a
			// CI runner is: the card's Start now is how a person gets past it.
			await this.page(
				`document.querySelector('button[title="Start this session now, gate or no gate"]')?.click()`,
			);
		}
		throw new Error(`no session started with "${task}"`);
	}
}

const CONNECT = "Connect Odin to your work";
const WELCOME = "What should Odin do first?";
/** On the first task once it has a session: a new install is in Simple mode. */
const STARTED = "Show the whole conversation";
const SIGN_IN = "Sign in to Claude and start";
const FINISH = "Finish signing in, in your browser";
const TASK = "List the open questions";

const FLOWS: Record<string, (computer: Computer) => Promise<void>> = {
	"signed out": async (pc) => {
		pc.addRepo();
		await pc.boot();
		await pc.passConnect();
		await pc.sees(WELCOME);
		await pc.sees("What changed in web-app this week?");
		await pc.sees("without asking at each step");
		// The sign-in comes with the task: no strip asks for it as well.
		await pc.seesNot("Sessions run on your Claude account");
		await pc.seesNot(STARTED);
		await pc.shoot("welcome");
		await pc.write(TASK);
		await pc.click(SIGN_IN);
		await pc.sees(FINISH);
		await pc.sees(`"${TASK}" starts by itself`);
		await pc.click("I signed in");
		await pc.sees("Claude is still signed out");
		await pc.shoot("sign-in");
		if (pc.findSession(TASK))
			throw new Error("the task started before the sign-in");
		pc.touch("login-ok");
		await pc.session(TASK);
		await pc.sees(STARTED);
		await pc.sees(TASK);
		await pc.shoot("started");
	},
	"connect step": async (pc) => {
		await pc.boot();
		await pc.sees(CONNECT, 60_000);
		for (const row of ["Slack", "GitHub", "Remote computer (AWS)", "Teammates"])
			await pc.sees(row);
		await pc.seesNot("Connect GitHub to continue");
		await pc.shoot("connect");
		await pc.press("Connect Slack");
		await pc.press("Close Slack");
		await pc.press("Connect Remote computer (AWS)");
		await pc.sees("Your company's AWS address", 40_000);
		// Coming back from the browser searches AWS again: the sign-in stays.
		const kept = await pc.page<boolean>(`(async () => {
			const box = document.querySelector('input[aria-label="AWS access portal address"]');
			window.dispatchEvent(new Event("blur"));
			window.dispatchEvent(new Event("focus"));
			for (let i = 0; i < 40; i++) {
				await new Promise((r) => setTimeout(r, 50));
				if (!box?.isConnected) return false;
			}
			return !!box;
		})()`);
		if (!kept) throw new Error("the AWS sign-in started over on focus");
		await pc.shoot("connect-aws");
		await pc.press("Connect Teammates");
		await pc.sees("Your team link");
		await pc.shoot("connect-team");
		// Closed here, it opens here again.
		await pc.quit();
		await pc.boot();
		await pc.passConnect();
		await pc.sees(WELCOME);
		await pc.seesNot(CONNECT);
	},
	"cloud-only team": async (pc) => {
		mkdirSync(join(pc.home, ".config"), { recursive: true });
		writeFileSync(
			join(pc.home, ".config", "odin.json"),
			JSON.stringify({
				cloudOnlyTeams: "acme/product",
				cloudOnlyKnown: { key: "acme/product", answer: "yes" },
			}),
		);
		pc.touch("login-ok");
		await pc.boot();
		await pc.sees("Connect GitHub to continue", 60_000);
		await pc.shoot("needs-github");
		const canSkip = await pc.click("Continue").then(
			() => true,
			() => false,
		);
		if (canSkip) throw new Error("Continue works without GitHub");
		pc.connectGithub();
		await pc.passConnect();
		await pc.sees(WELCOME);
		await pc.write(TASK);
		await pc.click("Start");
		await pc.sees("sessions run on the remote computer only");
		await pc.shoot("no-remote");
		if (pc.findSession(TASK)) throw new Error("the task ran on this computer");
	},
	"recent conversation": async (pc) => {
		const id = crypto.randomUUID();
		pc.addRepo();
		pc.addConversation(id, "Make the export button faster");
		pc.touch("login-ok");
		await pc.boot();
		await pc.passConnect();
		await pc.sees('Pick up "Make the export button faster"');
		await pc.shoot("welcome");
		await pc.click("Start");
		const { args } = await pc.session("Carry on from where this conversation");
		if (!args.includes(`--resume\n${id}`))
			throw new Error(`the session does not resume it: ${args}`);
		await pc.sees(STARTED);
	},
	"no folders": async (pc) => {
		pc.touch("login-ok");
		await pc.boot();
		await pc.passConnect();
		await pc.sees(WELCOME);
		await pc.sees("Turn my notes into a plan");
		await pc.sees("Odin. Odin reads and changes files there");
		await pc.seesNot("What changed");
		await pc.shoot("welcome");
		if (existsSync(join(pc.home, "Odin")))
			throw new Error("~/Odin was made before a task needed it");
		await pc.click("Turn my notes into a plan");
		await pc.write("Smoke note: ship on Friday");
		await pc.click("Start");
		const { cwd } = await pc.session("ship on Friday");
		if (cwd !== join(pc.home, "Odin"))
			throw new Error(`the session runs in ${cwd}`);
		await pc.sees(STARTED);
	},
	"no Git": async (pc) => {
		pc.addRepo();
		pc.touch("login-ok");
		pc.touch("no-git");
		await pc.boot();
		await pc.passConnect();
		await pc.sees(WELCOME);
		await pc.sees("This task needs Git");
		await pc.shoot("welcome");
		await pc.click("Pick a task without Git");
		await pc.seesNot("This task needs Git");
		await pc.click("Start");
		await pc.session("Turn my notes into a plan");
		await pc.sees(STARTED);
	},
	"sum it up": async (pc) => {
		pc.addRepo();
		pc.touch("login-ok");
		pc.answerWith(
			TASK,
			"Two things are open.\n\nACTION ITEMS\n1. Choose who pastes the address [Each person | Nobody]",
			[
				"TITLE: Open questions",
				"GOAL: List what is open.",
				"STATUS: Waiting on you.",
				"NEXT: Choose who pastes the address.",
				"URGENCY: needs-you",
				"EXPLAIN:",
				"Alex is building a new first screen and needs two things from you.",
				"",
				"**1. The client ID, so Alex can test**",
				"- Odin uses it to tell the site which app is asking.",
				"- It isn't a password, so it's fine to share.",
				"",
				"**2. The sign-in address, built into the app**",
				"- With it, people would only click Connect.",
				"",
				"**The problem:** anyone can download the app, so the address would be in every copy.",
				"",
				"**What I suggest:** say yes to the ID and no to the address. The cost is one paste per person.",
			].join("\n"),
		);
		await pc.boot();
		await pc.passConnect();
		await pc.sees(WELCOME);
		await pc.write(TASK);
		await pc.click("Start");
		await pc.session(TASK);
		await pc.sees("Now: needs you", 40_000);
		await pc.sees("Sum it up");
		await pc.seesNot("What I suggest:");
		await pc.click("Sum it up");
		await pc.sees("What I suggest: say yes to the ID");
		await pc.seesNot("**");
		await pc.shoot("explained");
		await pc.click("Sum it up");
		await pc.seesNot("What I suggest:");
	},
	"Claude asks first": async (pc) => {
		pc.touch("login-ok");
		pc.touch("asks-first");
		await pc.boot();
		await pc.passConnect();
		await pc.sees(WELCOME);
		await pc.write(TASK);
		await pc.click("Start");
		await pc.session(TASK);
		// The question is on the task itself, and stays there to be answered.
		await pc.sees("Now: needs you", 45_000);
		await pc.sees("Yes, allow external imports");
		await pc.seesNot("Not on disk yet");
		await pc.shoot("question");
		const gone = await pc.page<number>(`(async () => {
			let gone = 0;
			for (let i = 0; i < 80; i++) {
				await new Promise((r) => setTimeout(r, 100));
				if (!document.body.innerText.includes("Yes, allow external imports")) gone++;
			}
			return gone;
		})()`);
		if (gone)
			throw new Error(`the question left the screen ${gone} times in 8s`);
	},
	"closed midway": async (pc) => {
		pc.addRepo();
		await pc.boot();
		await pc.passConnect();
		await pc.sees(WELCOME);
		await pc.write(TASK);
		await pc.click(SIGN_IN);
		await pc.sees(FINISH);
		await pc.quit();
		await pc.boot();
		await pc.sees("Claude is signed out", 60_000);
		await pc.sees(TASK);
		await pc.shoot("after-restart");
		pc.touch("login-ok");
		const { pid } = await pc.session(TASK);
		await pc.sees(STARTED);
		// It ends with no answer: the card says so, and starts it again.
		process.kill(pid, "SIGKILL");
		rmSync(join(pc.home, `ran-${pid}`));
		await pc.sees("This session stopped", 40_000);
		await pc.shoot("session-stopped");
		await pc.click("Try again");
		await pc.session(TASK);
	},
};

/**
 * Windows runs claude.exe only, so the stand-in cannot sign in or start a
 * session there: this one stops at the sign-in.
 */
const WINDOWS_FLOWS: typeof FLOWS = {
	"Windows, no Claude": async (pc) => {
		await pc.boot();
		await pc.passConnect();
		await pc.sees(WELCOME);
		await pc.write(TASK);
		await pc.click(SIGN_IN);
		await pc.sees(`"${TASK}" is still here`);
		await pc.shoot("no-claude");
		await pc.quit();
		await pc.boot();
		await pc.sees("Claude is signed out", 60_000);
		await pc.sees(TASK);
	},
};

const only = process.argv[2] ?? "";
const flows = Object.entries(WIN ? WINDOWS_FLOWS : FLOWS).filter(([name]) =>
	name.includes(only),
);
let broken = 0;
async function run(name: string, flow: (computer: Computer) => Promise<void>) {
	const computer = new Computer(name);
	try {
		await Promise.race([
			flow(computer),
			sleep(180_000).then(() => {
				throw new Error("timed out");
			}),
		]);
		console.log(`ok   first start, ${name}`);
	} catch (error) {
		broken++;
		const text = await Promise.race([
			computer.text().catch(() => ""),
			sleep(3000),
		]);
		console.log(
			`FAIL first start, ${name}: ${(error as Error).message}\n     page: ${String(text).replace(/\s+/g, " ").slice(0, 600)}\n${computer.log.slice(-3000)}`,
		);
		await Promise.race([computer.shoot("failed"), sleep(3000)]);
	}
	await computer.destroy();
}
// Two at a time: a CI machine is slow with four apps at once.
await Promise.all(
	[0, 1].map(async (lane) => {
		for (const [i, [name, flow]] of flows.entries())
			if (i % 2 === lane) await run(name, flow);
	}),
);
process.exit(broken ? 1 : 0);
