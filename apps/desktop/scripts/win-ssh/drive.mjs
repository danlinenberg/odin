import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const SHOTS = process.env.SMOKE_SHOTS_DIR;
mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let log = "",
	app,
	ws,
	id = 0;
const waiting = new Map();
const pwsh = (...a) => {
	const r = spawnSync("pwsh", ["-NoProfile", "-File", ...a], {
		encoding: "utf8",
		timeout: 40000,
	});
	return (r.stdout ?? "") + (r.stderr ?? "");
};
const desk = (name) =>
	console.log(
		name,
		"\n" + pwsh(`${import.meta.dirname}/desk.ps1`, `${SHOTS}/desk-${name}.png`),
	);
setTimeout(() => {
	console.log("WATCHDOG", log.slice(-5000));
	process.exit(2);
}, 20 * 60000);
const send = (method, params = {}, ms = 20000) =>
	new Promise((r, no) => {
		setTimeout(() => no(new Error(`no answer: ${method}`)), ms);
		waiting.set(++id, r);
		ws.send(JSON.stringify({ id, method, params }));
	});
async function attach() {
	const list = await (await fetch("http://127.0.0.1:9333/json")).json();
	const t = list.find((x) => x.type === "page" && x.url.includes("index.html"));
	if (!t) throw new Error(`no window in ${list.length}`);
	ws?.close();
	ws = new WebSocket(t.webSocketDebuggerUrl);
	await new Promise((r, no) => {
		ws.addEventListener("open", r);
		ws.addEventListener("error", () => no(new Error("ws refused")));
	});
	ws.addEventListener("message", (m) => {
		const d = JSON.parse(m.data);
		waiting.get(d.id)?.(d);
	});
}
async function launch(name) {
	console.log(`=== ${name}`);
	log = "";
	if (name === "smoke-mode") process.env.ODIN_SMOKE = "1";
	app = spawn(
		process.env.ODIN_EXE,
		[process.env.ODIN_APP, "--remote-debugging-port=9333"],
		{
			stdio: ["ignore", "pipe", "pipe"],
		},
	);
	for (const s of [app.stdout, app.stderr])
		s.on("data", (d) => {
			log += d;
		});
	const t0 = Date.now();
	let ok = 0;
	while (Date.now() - t0 < 75000) {
		await sleep(3000);
		const at = Math.round((Date.now() - t0) / 1000);
		try {
			await attach();
			await send("Runtime.evaluate", { expression: "1" }, 4000);
			ok++;
			console.log(at, "answers");
		} catch (e) {
			ok = 0;
			console.log(at, e.message);
			if (/Runtime/.test(e.message)) {
				desk(`box-${at}`);
				pwsh(`${import.meta.dirname}/esc.ps1`);
			}
		}
		if (ok >= 6) break;
	}
	desk(name);
	if (ok >= 6) return true;
	console.log(log.slice(-1500));
	spawnSync("taskkill", ["/F", "/T", "/PID", String(app.pid)]);
	await sleep(3000);
	return false;
}
const page = async (code) => {
	const r = await send("Runtime.evaluate", {
		expression: code,
		awaitPromise: true,
		returnByValue: true,
	});
	if (r.result?.exceptionDetails)
		throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 500));
	return r.result?.result?.value;
};
const shot = async (name) => {
	try {
		const r = await send("Page.captureScreenshot", { format: "png" });
		if (r.result?.data)
			writeFileSync(
				`${SHOTS}/${name}.png`,
				Buffer.from(r.result.data, "base64"),
			);
	} catch (e) {
		console.log("no shot", name, e.message);
	}
};
const text = () => page("document.body.innerText");
const fill = (sel, v) =>
	page(
		`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return false;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(v)});e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`,
	);
const form =
	"document.querySelector('input[aria-label=\"Address of the machine\"]')?.closest('form')";
const connect = async () => {
	await sleep(500);
	await page(`${form}.querySelector('button[type=submit]').click()`);
};
const state = () =>
	page(
		`(()=>{const f=${form};return f?{button:f.querySelector('button[type=submit]').innerText,password:!!f.querySelector('input[type=password]'),row:f.parentElement.parentElement.innerText.slice(-700)}:null})()`,
	);
const until = async (what, ms, test) => {
	const end = Date.now() + ms;
	let last = "";
	while (Date.now() < end) {
		const s = await state();
		if (s?.button !== last) {
			last = s?.button;
			console.log(new Date().toISOString().slice(11, 19), "button:", last);
		}
		const v = await test(s);
		if (v) return v;
		await sleep(1000);
	}
	console.log((await text()).slice(-3000));
	throw new Error(`timed out: ${what}`);
};
const click = async (label) => {
	const found = await page(
		`(()=>{const l=(e)=>(e.getAttribute('aria-label')||e.getAttribute('title')||e.textContent||'').trim();const e=[...document.querySelectorAll('button,a')].find((e)=>l(e).startsWith(${JSON.stringify(label)}));e?.click();return !!e})()`,
	);
	if (!found) throw new Error(`nothing labelled ${label}`);
	await sleep(1500);
};
let failed = false;
try {
	if (
		!(await launch("first")) &&
		!(await launch("second")) &&
		!(await launch("smoke-mode"))
	)
		throw new Error("no launch answered");
	await shot("1-first-run");
	console.log("FIRST RUN:\n", (await text()).slice(0, 1500));
	await click("Settings");
	await click("Remote");
	console.log("route:", await page("location.hash"));
	await sleep(3000);
	await shot("2-settings-remote");
	console.log("REMOTE:\n", (await text()).slice(0, 3500));
	await click("Add a machine over SSH");
	await sleep(1000);
	await fill('input[aria-label="Address of the machine"]', "127.0.0.1");
	await fill('input[aria-label="User on the machine"]', "tester");
	await fill('input[aria-label="SSH port"]', "2222");
	await connect();
	await until("password box", 60000, (s) => s?.password);
	await shot("3-asks-password");
	console.log("PASS asks for a password");
	await fill(
		'input[type="password"][aria-label^="Password for"]',
		"wrong-pass",
	);
	await connect();
	await until("wrong password", 60000, async () =>
		(await text()).includes("Wrong password for"),
	);
	await shot("4-wrong-password");
	console.log("PASS says wrong password");
	await fill(
		'input[type="password"][aria-label^="Password for"]',
		"right-pass-1",
	);
	await connect();
	await sleep(3000);
	const t0 = Date.now();
	const seen = new Set();
	const end = await until("setup", 7 * 60000, async (s) => {
		const raw = log.split("\n").filter((l) => l.includes("[claude-login-raw]"));
		if (raw.length > 1) {
			await shot("claude-wait");
			desk("claude-wait");
			console.log(raw.join("\n"));
			return (await text()).includes("paste the code")
				? "claude-code-box"
				: "no-code-box";
		}

		if (s?.button?.includes("Claude") || Date.now() - t0 > 60000)
			for (const after of [60, 100, 160])
				if (Date.now() - t0 > after * 1000 && !seen.has(after)) {
					seen.add(after);
					await shot(`waiting-${after}`);
					desk(`waiting-${after}`);
				}

		if (
			await page(
				"!!document.querySelector('input[aria-label=\"Paste the code from the Claude page\"]')",
			)
		)
			return "claude-code-box";
		if (s?.button === "Connect") return `stopped: ${s.row}`;
		return null;
	});
	await sleep(5000);
	await shot("5-after-setup");
	console.log("END:", end);
	if (end !== "claude-code-box") failed = true;
} catch (e) {
	console.log("FAIL", e.message);
	desk("fail");
	await shot("fail").catch(() => {});
	failed = true;
}
console.log("APP LOG:\n", log.slice(-5000));
app.kill();
process.exit(failed ? 1 : 0);
