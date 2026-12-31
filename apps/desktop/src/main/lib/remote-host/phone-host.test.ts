import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	bunInstallScript,
	phoneHostBoardScript,
	phoneHostScript,
} from "./phone-host";

const home = mkdtempSync(join(tmpdir(), "odin-phone-host-mac-"));
const dir = join(home, ".odin", "phone-host");
// A stand-in bun of the pinned version: `serve` records its start and stays up.
mkdirSync(join(home, ".odin", "bin"), { recursive: true });
writeFileSync(
	join(home, ".odin", "bin", "bun"),
	`#!/bin/sh
[ "$1" = --version ] && { echo 1.3.14; exit 0; }
[ "$2" = serve ] && { echo $$ > "$HOME/.odin/phone-host/server.pid"; echo start >> "$HOME/starts"; sleep 30; }
`,
);
chmodSync(join(home, ".odin", "bin", "bun"), 0o755);

const run = (script: string, input: string) =>
	spawnSync("bash", ["-c", script], {
		input,
		env: { PATH: process.env.PATH, HOME: home },
		encoding: "utf8",
	});
const starts = () => {
	try {
		return readFileSync(join(home, "starts"), "utf8").split("\n").length - 1;
	} catch {
		return 0;
	}
};
const config = {
	relay: "wss://relay.example",
	name: "dev-box",
	board: { host: "dev-box", sessions: [] },
	owners: ["github:dan", "machine:mac-1"],
	phones: [
		{
			key: "phone-key",
			name: "iPhone",
			added: "2026-11-02",
			push: { token: "apns-token", topic: "app" },
		},
	],
};
const hasSetsid = spawnSync("sh", ["-c", "command -v setsid"]).status === 0;
const hasProc =
	hasSetsid &&
	spawnSync("sh", ["-c", "command -v pgrep && [ -d /proc/self ]"]).status === 0;
const alive = (pid: number) =>
	spawnSync("kill", ["-0", String(pid)]).status === 0;

afterAll(() => {
	spawnSync("sh", ["-c", `kill $(cat ${dir}/server.pid) 2>/dev/null`]);
});

test("bun is pinned by version and SHA-256, for both architectures", () => {
	expect(bunInstallScript).toContain("bun-v1.3.14/bun-linux-$a.zip");
	expect(bunInstallScript).toContain("sha256sum -c");
	expect(bunInstallScript).toContain("x64-baseline");
	expect(bunInstallScript).toContain("aarch64");
});

test("the board alone goes to a host that has the server, and to no other", () => {
	const fresh = mkdtempSync(join(tmpdir(), "odin-phone-host-board-"));
	const board = {
		host: "dev-box",
		sessions: [{ sessionId: "s" }],
	} as typeof config.board;
	const send = () =>
		spawnSync("bash", ["-c", phoneHostBoardScript(board, config.owners)], {
			env: { PATH: process.env.PATH, HOME: fresh },
			encoding: "utf8",
		});
	const there = join(fresh, ".odin", "phone-host");
	// No server yet: the token push installs it, with the board.
	expect(send().status).toBe(0);
	expect(existsSync(join(there, "board.json"))).toBe(false);
	mkdirSync(there, { recursive: true });
	writeFileSync(join(there, "phone-host.js"), "// v1");
	expect(send().status).toBe(0);
	expect(readFileSync(join(there, "board.json"), "utf8")).toContain('"s"');
	expect(statSync(join(there, "board.json")).mode & 0o777).toBe(0o600);
});

test.skipIf(!hasSetsid)(
	"installs the server, writes its relay and board, starts it once, and restarts it on a new build",
	async () => {
		expect(run(phoneHostScript(config), "// v1").status).toBe(0);
		await Bun.sleep(300);
		expect(readFileSync(join(dir, "phone-host.js"), "utf8")).toBe("// v1");
		expect(JSON.parse(readFileSync(join(dir, "config.json"), "utf8"))).toEqual({
			relay: "wss://relay.example",
			name: "dev-box",
		});
		expect(JSON.parse(readFileSync(join(dir, "board.json"), "utf8")).host).toBe(
			"dev-box",
		);
		// The laptop's phones, with the push tokens the host notifies them by.
		expect(
			JSON.parse(readFileSync(join(dir, "laptop-devices.json"), "utf8")),
		).toEqual(config.phones);
		expect(statSync(join(dir, "laptop-devices.json")).mode & 0o777).toBe(0o600);
		expect(statSync(dir).mode & 0o777).toBe(0o700);
		expect(statSync(join(dir, "config.json")).mode & 0o777).toBe(0o600);
		expect(starts()).toBe(1);
		// Its unit is enabled, for the host's next boot; sessions it starts outlive it.
		const units = join(home, ".config", "systemd", "user");
		const unit = readFileSync(
			join(units, "default.target.wants", "odin-phone-host.service"),
			"utf8",
		);
		expect(unit).toContain("phone-host.js serve");
		expect(unit).toContain("KillMode=process");

		// Same build, new board: the running server reads it, no restart.
		const board = { host: "dev-box", sessions: [{ sessionId: "s" }] };
		expect(
			run(
				phoneHostScript({ ...config, board: board as typeof config.board }),
				"// v1",
			).status,
		).toBe(0);
		await Bun.sleep(300);
		expect(starts()).toBe(1);
		expect(readFileSync(join(dir, "board.json"), "utf8")).toContain('"s"');

		// A new build restarts it.
		const before = readFileSync(join(dir, "server.pid"), "utf8").trim();
		expect(run(phoneHostScript(config), "// v2").status).toBe(0);
		await Bun.sleep(1_500);
		expect(starts()).toBe(2);
		expect(readFileSync(join(dir, "server.pid"), "utf8").trim()).not.toBe(
			before,
		);
	},
);

test.skipIf(!hasSetsid)(
	"another Odin user's laptop gets no board or phones into this Linux user",
	() => {
		const before = readFileSync(join(dir, "laptop-devices.json"), "utf8");
		const other = run(
			phoneHostScript({
				...config,
				owners: ["github:someone-else", "machine:mac-2"],
				phones: [{ key: "their-phone", name: "iPhone", added: "2026-11-02" }],
			}),
			"// v2",
		);
		expect(other.status).toBe(4);
		expect(other.stderr).toContain("belongs to another Odin user");
		expect(readFileSync(join(dir, "laptop-devices.json"), "utf8")).toBe(before);
	},
);

test.skipIf(!hasProc)(
	"a new build stops a stray second server too, not only the pid file's",
	async () => {
		const pidFile = join(dir, "server.pid");
		const first = readFileSync(pidFile, "utf8").trim();
		// A second server an overlapping push started, then lost the pid file to the first.
		const stray = Bun.spawn(
			[join(home, ".odin", "bin", "bun"), join(dir, "phone-host.js"), "serve"],
			{ env: { PATH: process.env.PATH, HOME: home } },
		);
		await Bun.sleep(300);
		writeFileSync(pidFile, first);
		const before = starts();
		expect(run(phoneHostScript(config), "// v3").status).toBe(0);
		await Bun.sleep(1_500);
		expect(alive(stray.pid)).toBe(false);
		expect(alive(Number(first))).toBe(false);
		expect(starts()).toBe(before + 1);
	},
);

test.skipIf(!hasProc)(
	"a server of the same user in another home is left alone",
	async () => {
		// This test's own home beside the user's real one: a run of these tests
		// on a remote host stopped the phone server that answers there.
		const other = mkdtempSync(join(tmpdir(), "odin-phone-host-other-"));
		const bun = join(other, "bun");
		writeFileSync(bun, "#!/bin/sh\nsleep 30\n");
		chmodSync(bun, 0o755);
		const theirs = Bun.spawn([
			bun,
			join(other, ".odin", "phone-host", "phone-host.js"),
			"serve",
		]);
		try {
			await Bun.sleep(300);
			expect(run(phoneHostScript(config), "// v4").status).toBe(0);
			await Bun.sleep(300);
			expect(alive(theirs.pid)).toBe(true);
		} finally {
			theirs.kill();
		}
	},
);
