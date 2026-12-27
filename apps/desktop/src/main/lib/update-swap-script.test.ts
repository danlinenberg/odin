import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shellQuote, swapScript } from "./update-swap-script";

const script = swapScript({
	appBundle: "/Applications/Odin.app",
	mountPoint: "/tmp/odin-update-x/mnt",
	workDir: "/tmp/odin-update-x",
});

describe("swapScript", () => {
	test("is valid bash", () => {
		const parsed = spawnSync("/bin/bash", ["-n"], { input: script });
		expect(parsed.stderr.toString()).toBe("");
		expect(parsed.status).toBe(0);
	});

	test("survives a path that would break naive quoting", () => {
		const nasty = swapScript({
			appBundle: "/Volumes/My Disk/It's Odin.app",
			mountPoint: "/tmp/m",
			workDir: "/tmp/w",
		});
		expect(spawnSync("/bin/bash", ["-n"], { input: nasty }).status).toBe(0);
		expect(nasty).toContain(`APP='/Volumes/My Disk/It'\\''s Odin.app'`);
	});

	test("an idle update reopens Odin in the background, also when the swap can't start", () => {
		const idle = swapScript({
			appBundle: "/Applications/Odin.app",
			mountPoint: "/tmp/m",
			workDir: "/tmp/w",
			background: true,
		});
		expect(idle.match(/^\s*open .*$/gm)?.map((line) => line.trim())).toEqual([
			'open -g -a "$APP" --args --background-launch',
			'open -g -a "$APP" --args --background-launch',
		]);
		expect(script.match(/^\s*open -a "\$APP"$/gm)).toHaveLength(2);
	});

	test("shellQuote closes the quote it opens", () => {
		expect(shellQuote("a'b")).toBe(`'a'\\''b'`);
	});
});

/**
 * The wait loop gates an `mv` of the installed bundle, so it has to see the UI
 * and not see the daemon - which runs the same binary from the same bundle.
 * `ps` is stubbed with a shell function so the real process table stays out of
 * it; the stub also carries a grep whose own argv holds the bundle path, the
 * self-match that `grep -vw grep` fails to filter under ugrep.
 */
function uiRunning(processTable: string): boolean {
	const dir = mkdtempSync(join(tmpdir(), "swap-script-test-"));
	const path = join(dir, "check.sh");
	const body = script.slice(
		script.indexOf("ui_running() {"),
		script.indexOf("for _ in $(seq 60); do"),
	);
	writeFileSync(
		path,
		`APP=/Applications/Odin.app\nps() { printf '%s' ${shellQuote(processTable)}; }\n${body}\nui_running\n`,
	);
	return spawnSync("/bin/bash", [path]).status === 0;
}

describe("the wait loop's UI check", () => {
	const UI = "  501 /Applications/Odin.app/Contents/MacOS/Odin\n";
	const DAEMON =
		"  502 /Applications/Odin.app/Contents/MacOS/Odin /Applications/Odin.app/Contents/Resources/app.asar/dist/main/terminal-host.js\n";
	const HOST_SERVICE =
		"  504 /Applications/Odin.app/Contents/MacOS/Odin /Applications/Odin.app/Contents/Resources/app.asar/dist/main/host-service.js\n";
	const SELF_MATCHING_GREP =
		"  503 ugrep -F /Applications/Odin.app/Contents/MacOS/Odin\n";

	test("sees the UI", () => {
		expect(uiRunning(UI + DAEMON)).toBe(true);
	});

	test("does not see the background processes on their own", () => {
		expect(uiRunning(DAEMON + HOST_SERVICE)).toBe(false);
	});

	test("is not fooled by a grep carrying the path in its argv", () => {
		expect(uiRunning(DAEMON + SELF_MATCHING_GREP)).toBe(false);
	});
});

/**
 * The sweep deletes bundles parked by earlier updates. Launch Services keeps a
 * deleted bundle's record, so each has to be unregistered first, and the one
 * the surviving daemon runs from has to be left alone.
 */
describe("the stale bundle sweep", () => {
	test("unregisters every swept bundle and keeps the live one", () => {
		const home = mkdtempSync(join(tmpdir(), "swap-sweep-test-"));
		const stale = join(home, ".odin", "stale");
		const log = join(home, "lsregister.log");
		for (const name of ["Odin-1.app", "Odin-2.app", "Odin-3.app"]) {
			mkdirSync(join(stale, name), { recursive: true });
		}
		writeFileSync(join(home, ".odin", "terminal-host.pid"), "4242\n");
		const body = script.slice(
			script.indexOf('mkdir -p "$STALE_DIR"'),
			script.indexOf("# Park the old bundle"),
		);
		const path = join(home, "sweep.sh");
		writeFileSync(
			path,
			[
				`HOME=${shellQuote(home)}`,
				'STALE_DIR="$HOME/.odin/stale"',
				`LSREGISTER=lsregister_stub`,
				`lsregister_stub() { echo "$*" >>${shellQuote(log)}; }`,
				`lsof() { echo "n$STALE_DIR/Odin-2.app/Contents/MacOS/Odin"; }`,
				body,
			].join("\n"),
		);
		expect(spawnSync("/bin/bash", [path]).status).toBe(0);
		expect(readdirSync(stale)).toEqual(["Odin-2.app"]);
		expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([
			`-u ${stale}/Odin-1.app`,
			`-u ${stale}/Odin-3.app`,
		]);
	});
});
