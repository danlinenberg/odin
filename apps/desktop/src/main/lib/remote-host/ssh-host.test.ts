import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { type AuthenticationType, Server } from "ssh2";
import { AwsHost } from "./aws-host";
import { ownSetUpScript } from "./aws-instances";
import { hostFrom } from "./host-kind";
import { serviceCurrentScript } from "./host-tokens";
import { loginKeyPair } from "./ssh";
import {
	authorizeKeyScript,
	installKeyByPassword,
	SshHost,
	sshHostPlan,
} from "./ssh-host";
import * as sshLogin from "./ssh-login";

const bare = (key: string) => key.trim().split(/\s+/).slice(0, 2).join(" ");

/** An sshd that knows riley's key and any key a script on stdin lets in for another user. */
let ran: { user: string; command: string; stdin: string }[];
let allowed: Record<string, string[]>;
let passwords: Record<string, string>;
let sudo: boolean;
let server: Server;
let port: number;
let config: ReturnType<typeof spyOn>;

beforeEach(async () => {
	const mine = loginKeyPair();
	ran = [];
	sudo = true;
	allowed = { riley: [bare(mine.public)] };
	passwords = {};
	server = new Server({ hostKeys: [loginKeyPair().private] }, (client) => {
		let user = "";
		client.on("error", () => {});
		client.on("authentication", (ctx) => {
			const methods: AuthenticationType[] = passwords[ctx.username]
				? ["publickey", "password"]
				: ["publickey"];
			if (ctx.method === "password") {
				if (passwords[ctx.username] !== ctx.password)
					return ctx.reject(methods);
				user = ctx.username;
				return ctx.accept();
			}
			const key =
				ctx.method === "publickey"
					? `${ctx.key.algo} ${ctx.key.data.toString("base64")}`
					: "";
			if (!allowed[ctx.username]?.includes(key)) return ctx.reject(methods);
			user = ctx.username;
			ctx.accept();
		});
		client.on("session", (accept) =>
			accept().on("exec", (acceptExec, _reject, { command }) => {
				const stream = acceptExec();
				let stdin = "";
				stream.on("data", (chunk: Buffer) => {
					stdin += chunk;
				});
				stream.on("end", () => {
					ran.push({ user, command, stdin });
					const target = /^u=(\S+)$/m.exec(stdin)?.[1];
					const key = /(ssh-ed25519 \S+) odin-once/.exec(stdin)?.[1];
					if (sudo && target && key) allowed[target] = [key];
					const authorized = /echo '(\S+ \S+) odin'/.exec(stdin)?.[1];
					if (authorized)
						allowed[user] = [...(allowed[user] ?? []), authorized];
					stream.exit(sudo ? 0 : 1);
					stream.end();
				});
			}),
		);
	});
	await new Promise<void>((resolve) =>
		server.listen(0, "127.0.0.1", () => resolve()),
	);
	port = (server.address() as AddressInfo).port;
	config = spyOn(sshLogin, "sshConnectConfig").mockImplementation(
		async (host) => ({
			host: "127.0.0.1",
			port,
			username: host.user,
			privateKey: mine.private,
		}),
	);
});
afterEach(() => {
	config.mockRestore();
	server.close();
});

const box = { instanceId: "ssh-box", name: "box", address: "box" };
const own = () => hostFrom({ ...box, user: "riley" });
const rooted = () =>
	hostFrom({ ...box, user: "odin-riley", adminUser: "riley" });

test("a host with an address is an SSH host, any other is AWS's, and both stay plain data", () => {
	expect(own()).toBeInstanceOf(SshHost);
	expect(hostFrom({ instanceId: "i-1", user: "u" })).toBeInstanceOf(AwsHost);
	expect(JSON.parse(JSON.stringify(rooted()))).toEqual({
		...box,
		user: "odin-riley",
		adminUser: "riley",
	});
});

test("sessions' own Linux user gets in with a one-time key put there as root", async () => {
	(await rooted().connect()).end();
	expect(ran).toHaveLength(1);
	expect(ran[0].user).toBe("riley");
	expect(ran[0].command).toContain("sudo -n bash -s");
	expect(ran[0].stdin).toContain("u=odin-riley");
});

test("a login without sudo connects as itself and never asks for root", async () => {
	(await own().connect()).end();
	expect(ran).toEqual([]);
	await own().setUp("echo hi");
	expect(ran.at(-1)?.command).toBe("bash -s");
	expect(await own().mayReboot()).toBe(false);
	expect(own().hasRoot).toBe(false);
});

test("the tunnel lets the caller's key in, then reaches the SSH server", async () => {
	const key = loginKeyPair().public;
	const stream = await own().tunnel(key);
	expect(allowed.riley).toEqual([bare(key)]);
	const banner = await new Promise<string>((resolve) =>
		stream.once("data", (data: Buffer) => resolve(data.toString())),
	);
	expect(banner).toStartWith("SSH-2.0");
	stream.destroy();
});

test("Reboot is offered only while the admin login has passwordless sudo", async () => {
	expect(await rooted().mayReboot()).toBe(true);
	sudo = false;
	expect(await rooted().mayReboot()).toBe(false);
});

test("a refused login says what to do; a machine that does not answer is down", async () => {
	allowed = {};
	await expect(own().connect()).rejects.toThrow(
		"box refused the login as riley. Odin offers",
	);
	await expect(own().up()).rejects.toThrow("refused");
	allowed = { riley: [] };
	const closed = port;
	await new Promise<void>((resolve) => server.close(() => resolve()));
	port = closed;
	expect(await own().up()).toBe(false);
	await expect(own().connect()).rejects.toThrow("Can't reach box: ");
});

test("a setup script can't lose its tail to a command that reads stdin", async () => {
	await own().setUp("cat >/dev/null\necho after");
	expect(execFileSync("bash", ["-s"], { input: ran[0].stdin }).toString()).toBe(
		"after\n",
	);
});

const found = (over: Record<string, string> = {}) =>
	Object.entries({
		os: "Linux",
		home: "/home/riley",
		root: "no",
		install: "dnf",
		tmux: "/usr/bin/tmux",
		git: "/usr/bin/git",
		curl: "/usr/bin/curl",
		python3: "/usr/bin/python3",
		ffmpeg: "/usr/bin/ffmpeg",
		...over,
	})
		.map(([name, value]) => `${name}=${value}`)
		.join("\n");
const plan = (over?: Record<string, string>) =>
	sshHostPlan(found(over), "box", "riley", "odin-riley");

test("with sudo sessions get a Linux user of their own, without it they run as the login", () => {
	// What is missing is setup's to install when it has root.
	expect(plan({ root: "yes", tmux: "missing" })).toEqual({
		user: "odin-riley",
		adminUser: "riley",
	});
	expect(plan()).toEqual({ user: "riley" });
	expect(plan({ ffmpeg: "missing" }).advice).toContain(
		"sudo dnf install -y ffmpeg",
	);
});

test("a machine sessions can't run on is refused, with what its administrator must do", () => {
	expect(() => plan({ tmux: "missing", git: "missing" })).toThrow(
		"Ask its administrator to run: sudo dnf install -y tmux git.",
	);
	expect(() => plan({ os: "Darwin" })).toThrow("box runs Darwin");
	expect(() => plan({ home: "/data/riley" })).toThrow("/data/riley");
});

test("setup without root touches only the user's own account", () => {
	const script = ownSetUpScript("riley", ["github:riley"], []);
	expect(script).not.toContain("sudo");
	expect(script).not.toMatch(/> ?\/(etc|usr|var|opt)/);
	expect(script).toContain("systemctl --user");
	expect(script).toContain("https://claude.ai/install.sh");
	execFileSync("bash", ["-n"], { input: script });
	expect(serviceCurrentScript(own())).toContain(".odin/host/host-service.py");
	expect(serviceCurrentScript(rooted())).toContain(
		"/etc/systemd/system/odin-host-odin-riley.service",
	);
});

test("a machine that refuses the keys but takes a password asks for it once, then logs in by key", async () => {
	const key = allowed.riley[0];
	allowed = {};
	passwords = { riley: "right" };
	expect(await installKeyByPassword(own())).toBe("password");
	await expect(installKeyByPassword(own(), "wrong")).rejects.toThrow(
		"Wrong password for riley on box.",
	);
	expect(allowed.riley).toBeUndefined();
	expect(await installKeyByPassword(own(), "right")).toBeUndefined();
	expect(allowed.riley).toEqual([key]);
	(await own().connect()).end();
	// Now the key gets in: no password, and nothing run again.
	const runs = ran.length;
	expect(await installKeyByPassword(own())).toBeUndefined();
	expect(ran).toHaveLength(runs);
});

test("a machine that takes no password is left for setup to explain", async () => {
	allowed = {};
	expect(await installKeyByPassword(own(), "anything")).toBeUndefined();
	expect(ran).toEqual([]);
});

test("the key goes in authorized_keys once, with the modes sshd wants", () => {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), "odin-authkeys-"));
	try {
		const run = (script: string) =>
			execFileSync("bash", ["-s"], {
				input: script,
				env: { HOME: home, PATH: process.env.PATH },
			});
		const key = bare(loginKeyPair().public);
		run(authorizeKeyScript(key));
		const file = path.join(home, ".ssh", "authorized_keys");
		expect(fs.statSync(path.dirname(file)).mode & 0o777).toBe(0o700);
		expect(fs.statSync(file).mode & 0o777).toBe(0o600);
		// A last line with no line break, and the key there already.
		fs.writeFileSync(file, `ssh-rsa AAAAother me@laptop`);
		run(authorizeKeyScript(key));
		run(authorizeKeyScript(key));
		expect(fs.readFileSync(file, "utf8")).toBe(
			`ssh-rsa AAAAother me@laptop\n${key} odin\n`,
		);
	} finally {
		fs.rmSync(home, { recursive: true, force: true });
	}
	expect(() => authorizeKeyScript("ssh-ed25519 AAAA' ; rm -rf ~")).toThrow(
		"Not a public SSH key.",
	);
});
