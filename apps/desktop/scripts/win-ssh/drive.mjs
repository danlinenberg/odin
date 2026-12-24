import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
const SHOTS = process.env.SMOKE_SHOTS_DIR;
mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const app = spawn(process.env.ODIN_EXE, ["--remote-debugging-port=9333"], { stdio: ["ignore", "pipe", "pipe"] });
let log = "";
for (const s of [app.stdout, app.stderr]) s.on("data", (d) => { log += d; });
app.on("exit", (c) => console.log("app exited", c));
async function target() {
	for (let i = 0; i < 90; i++) {
		try {
			const list = await (await fetch("http://127.0.0.1:9333/json")).json();
			if (i % 15 === 0) console.log(list.map((x) => `${x.type} ${x.url}`).join("\n"));
			const t = list.find((x) => x.type === "page" && x.url.includes("index.html"));
			if (t) return t;
		} catch {}
		await sleep(1000);
	}
	throw new Error("no window");
}
setTimeout(() => { console.log("WATCHDOG", log.slice(-5000)); process.exit(2); }, 14 * 60000);
const found = await target();
console.log("window:", found.url);
const ws = new WebSocket(found.webSocketDebuggerUrl);
await new Promise((r, no) => { ws.addEventListener("open", r); ws.addEventListener("error", () => no(new Error("ws refused"))); });
console.log("attached");
let id = 0;
const waiting = new Map();
ws.addEventListener("message", (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d); });
const send = (method, params = {}) => new Promise((r, no) => { setTimeout(() => no(new Error(`no answer: ${method}`)), 20000); waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const page = async (code) => {
	const r = await send("Runtime.evaluate", { expression: code, awaitPromise: true, returnByValue: true });
	if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 500));
	return r.result?.result?.value;
};
const shot = async (name) => { try { const r = await send("Page.captureScreenshot", { format: "png" }); if (r.result?.data) writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(r.result.data, "base64")); } catch (e) { console.log("no shot", name, e.message); } };
const text = () => page("document.body.innerText");
const fill = (sel, v) => page(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return false;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(v)});e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
const form = "document.querySelector('input[aria-label=\"Address of the machine\"]')?.closest('form')";
const connect = async () => { await sleep(500); await page(`${form}.querySelector('button[type=submit]').click()`); };
const state = () => page(`(()=>{const f=${form};return f?{button:f.querySelector('button[type=submit]').innerText,password:!!f.querySelector('input[type=password]'),row:f.parentElement.parentElement.innerText.slice(-700)}:null})()`);
const until = async (what, ms, test) => {
	const end = Date.now() + ms; let last = "";
	while (Date.now() < end) {
		const s = await state();
		if (s?.button !== last) { last = s?.button; console.log(new Date().toISOString().slice(11, 19), "button:", last); }
		const v = await test(s);
		if (v) return v;
		await sleep(1000);
	}
	console.log((await text()).slice(-3000));
	throw new Error(`timed out: ${what}`);
};
let failed = false;
try {
	await sleep(15000);
	await shot("1-first-run");
	console.log("FIRST RUN:\n", (await text()).slice(0, 1500));
	await page("location.hash='#/settings/remote'");
	await sleep(4000);
	await shot("2-settings-remote");
	console.log("REMOTE:\n", (await text()).slice(0, 3500));
	await page("[...document.querySelectorAll('button')].find(b=>b.innerText.trim()==='Add a machine over SSH').click()");
	await sleep(1000);
	await fill('input[aria-label="Address of the machine"]', "127.0.0.1");
	await fill('input[aria-label="User on the machine"]', "tester");
	await fill('input[aria-label="SSH port"]', "2222");
	await connect();
	await until("password box", 60000, (s) => s?.password);
	await shot("3-asks-password");
	console.log("PASS asks for a password");
	await fill('input[type="password"][aria-label^="Password for"]', "wrong-pass");
	await connect();
	await until("wrong password", 60000, async () => (await text()).includes("Wrong password for"));
	await shot("4-wrong-password");
	console.log("PASS says wrong password");
	await fill('input[type="password"][aria-label^="Password for"]', "right-pass-1");
	await connect();
	await sleep(3000);
	const end = await until("setup", 10 * 60000, async (s) => {
		if (await page("!!document.querySelector('input[aria-label=\"Paste the code from the Claude page\"]')")) return "claude-code-box";
		if (s?.button === "Connect") return `stopped: ${s.row}`;
		return null;
	});
	await sleep(5000);
	await shot("5-after-setup");
	console.log("END:", end);
	if (end !== "claude-code-box") failed = true;
} catch (e) { console.log("FAIL", e.message); await shot("fail").catch(() => {}); failed = true; }
console.log("APP LOG:\n", log.slice(-5000));
app.kill();
process.exit(failed ? 1 : 0);
