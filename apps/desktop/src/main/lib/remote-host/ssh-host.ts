import { connect, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import { hostLoadCommand } from "shared/host-load";
import { type AuthenticationType, Client, type ConnectConfig } from "ssh2";
import { type Host, RemoteHost } from "./host-base";
import { homePath } from "./session";
import { type HostLogin, loginKeyPair, runOnHost } from "./ssh";
import {
	publicKeyToInstall,
	SSH_LOGIN_HELP,
	sshConnectConfig,
} from "./ssh-login";
import { keyRefused, oneTimeKeyScript } from "./ssm";

/** Runs the script on stdin as root: the login is root, or has passwordless sudo. */
const ROOT_BASH =
	'if [ "$(id -u)" = 0 ]; then bash -s; else sudo -n bash -s; fi';

/**
 * A script to pipe into `bash -s`. Bash reads the whole group before it runs
 * any of it, and gives it no stdin: an apt-get or curl in it would otherwise
 * read the rest of the script as its own input.
 */
const piped = (script: string) => `{\n${script}\n} </dev/null\n`;

/**
 * A Linux machine reached over SSH with the user's own key (ssh-login), added
 * in Settings. When that login has passwordless sudo it is `adminUser`, and
 * sessions run as a Linux user of their own, as on an EC2 host. Without sudo
 * there is no `adminUser`: sessions run as the login itself.
 */
export class SshHost extends RemoteHost {
	async connect(): Promise<Client> {
		if (!this.adminUser || this.user === this.adminUser)
			return open(await sshConnectConfig(this)).catch((err) => {
				throw this.explained(
					err,
					`refused the login as ${this.user}. ${SSH_LOGIN_HELP}`,
				);
			});
		// Odin's own Linux user there has no key: a one-time one, through the admin login.
		const key = loginKeyPair();
		await this.allowKey(key.public);
		return open({
			...(await sshConnectConfig(this)),
			agent: undefined,
			privateKey: key.private,
		}).catch((err) => {
			throw this.explained(
				err,
				`refused Odin's login as ${this.user}. Its SSH server may let in only some users (AllowUsers or AllowGroups in sshd_config).`,
			);
		});
	}
	async tunnel(publicKey: string): Promise<Duplex> {
		await this.allowKey(publicKey);
		const { host, port } = await sshConnectConfig(this);
		return new Promise<Socket>((resolve, reject) => {
			const socket = connect(port ?? 22, host ?? "", () => resolve(socket));
			socket.once("error", reject);
		});
	}
	async mayReboot(): Promise<boolean> {
		if (!this.hasRoot) return false;
		return this.asRoot("true").then(
			() => true,
			() => false,
		);
	}
	async reboot(): Promise<void> {
		// Behind the answer: a reboot that cuts the connection reads as a failure.
		await this.asRoot("(sleep 1; reboot) >/dev/null 2>&1 &");
	}
	setUp(script: string): Promise<string> {
		return this.asRoot(script);
	}
	/** There is no cloud to ask: a machine that can't be reached is down. */
	async up(): Promise<boolean> {
		try {
			(await this.asAdmin().connect()).end();
			return true;
		} catch (err) {
			if (unreachable(err)) return false;
			throw err;
		}
	}
	/** Shared with other work, so launches go by its measured CPU, not its load. */
	get loadCommand() {
		return hostLoadCommand(true, homePath(this.reposRoot ?? "~/repos"));
	}
	get hasRoot() {
		return Boolean(this.adminUser);
	}
	get adminHelp() {
		return this.hasRoot
			? `check that ${this.adminUser} can still run sudo on ${this.label} without a password.`
			: `ask the administrator of ${this.label}: ${this.user} has no passwordless sudo there.`;
	}

	private get label() {
		return this.name || this.address;
	}
	/** As root; as the login itself on a machine without root. */
	private async asRoot(script: string): Promise<string> {
		const client = await this.asAdmin().connect();
		try {
			return await runOnHost(
				client,
				this.hasRoot ? ROOT_BASH : "bash -s",
				piped(script),
			);
		} finally {
			client.end();
		}
	}
	/** Lets `publicKey` log in as `user` for a few minutes. */
	private async allowKey(publicKey: string): Promise<void> {
		await this.asRoot(oneTimeKeyScript(this.user, publicKey));
	}
	private explained(err: unknown, refused: string): unknown {
		if (keyRefused(err)) return new Error(`${this.label} ${refused}`);
		if (/verification failed/i.test(String(err)))
			return new Error(
				`${this.label} answered with another host key than the one Odin saw first. If you reinstalled the machine, remove it in Settings > Remote and add it again.`,
			);
		// The code stays on it: up() and the pane's retries tell by it.
		if (unreachable(err))
			return Object.assign(
				new Error(
					`Can't reach ${this.label}: ${(err as Error).message}. Check its address and port, and that this computer is on its network or VPN.`,
				),
				{
					code: (err as { code?: string }).code,
					level: (err as { level?: string }).level,
				},
			);
		return err;
	}
}

const unreachable = (err: unknown) =>
	/^(ECONNREFUSED|EHOSTUNREACH|EHOSTDOWN|ENETUNREACH|ETIMEDOUT|ENOTFOUND)$/.test(
		(err as { code?: string })?.code ?? "",
	) || (err as { level?: string })?.level === "client-timeout";

async function open(config: ConnectConfig): Promise<Client> {
	const client = new Client();
	const { password } = config;
	// A server that asks for the password as a prompt (PAM) gets it there too.
	if (password)
		client.on("keyboard-interactive", (_name, _text, _lang, prompts, finish) =>
			finish(prompts.map(() => password)),
		);
	await new Promise<void>((resolve, reject) => {
		// Not once: a late second error nobody hears crashes the app.
		client.once("ready", resolve).on("error", (err) => {
			client.end();
			reject(err);
		});
		client.connect({
			...config,
			readyTimeout: 20_000,
			// A connection that died quietly ends within 30s.
			keepaliveInterval: 10_000,
			keepaliveCountMax: 3,
		});
	});
	return client;
}

/**
 * Appends `publicKey` ("type base64") to the login's ~/.ssh/authorized_keys
 * once, with the modes sshd insists on, and a line break first when the
 * file's last line has none.
 */
export function authorizeKeyScript(publicKey: string): string {
	if (!/^[\w@.-]+ [A-Za-z0-9+/=]+$/.test(publicKey))
		throw new Error("Not a public SSH key.");
	return [
		"mkdir -p ~/.ssh && chmod 700 ~/.ssh",
		"f=~/.ssh/authorized_keys",
		'touch "$f" && chmod 600 "$f"',
		`grep -qF '${publicKey}' "$f" || { [ -s "$f" ] && [ -n "$(tail -c1 "$f")" ] && echo >>"$f"; echo '${publicKey} odin' >>"$f"; }`,
	].join("\n");
}

/** Whether the machine would take a password (or a prompt for one) from this login. */
async function takesPassword(config: ConnectConfig): Promise<boolean> {
	let methods: string[] = [];
	await open({
		...config,
		agent: undefined,
		privateKey: undefined,
		// First call (left null): try "none" to learn what the server takes, then stop.
		authHandler: (left: AuthenticationType[] | null, _partial, next) => {
			if (!left) return next("none");
			methods = left;
			// ssh2 ends the login on false; its types leave that out.
			next(false as unknown as AuthenticationType);
		},
	}).then(
		(client) => client.end(),
		() => {},
	);
	return (
		methods.includes("password") || methods.includes("keyboard-interactive")
	);
}

/**
 * Before setup, for a machine that refuses the user's keys but takes a
 * password: logs in once with `password` and puts the key Odin offers in
 * ~/.ssh/authorized_keys, so every later login is by key. The password is
 * used for that one login and kept nowhere. "password" when one is needed
 * and not given; any other failure is left for setup to explain.
 */
export async function installKeyByPassword(
	host: HostLogin,
	password?: string,
): Promise<"password" | undefined> {
	const config = await sshConnectConfig(host);
	try {
		(await open(config)).end();
		return;
	} catch (err) {
		if (!keyRefused(err) || !(await takesPassword(config))) return;
	}
	if (!password) return "password";
	const client = await open({
		...config,
		agent: undefined,
		privateKey: undefined,
		password,
		tryKeyboard: true,
	}).catch((err) => {
		throw keyRefused(err)
			? new Error(
					`Wrong password for ${host.user} on ${host.name || host.address}.`,
				)
			: err;
	});
	try {
		await runOnHost(
			client,
			"bash -s",
			authorizeKeyScript(await publicKeyToInstall(config)),
		);
	} finally {
		client.end();
	}
}

/** What `inspectSshHost` finds, as name=value lines. */
const INSPECT_SCRIPT = [
	'echo "os=$(uname -s)"',
	'echo "home=$HOME"',
	'echo "root=$({ [ "$(id -u)" = 0 ] || sudo -n true; } >/dev/null 2>&1 && echo yes || echo no)"',
	'for p in apt-get dnf yum; do command -v $p >/dev/null && echo "install=$p" && break; done',
	'for t in tmux git curl python3 ffmpeg; do echo "$t=$(command -v $t || echo missing)"; done',
].join("\n");

/** How a machine is set up: who sessions run as, and what only its administrator can add. */
export interface SshHostPlan {
	user: string;
	adminUser?: string;
	/** What an administrator should install; sessions start without it. */
	advice?: string;
}

/**
 * How Odin uses a machine from what INSPECT_SCRIPT printed for `login`: with
 * sudo, sessions run as `odinUser` and setup installs the rest; without it,
 * as the login itself, so what sessions can't start without must be there.
 */
export function sshHostPlan(
	output: string,
	name: string,
	login: string,
	odinUser: string,
): SshHostPlan {
	const found = Object.fromEntries(
		output
			.split("\n")
			.map((line) => /^(\S+?)=(.*)$/.exec(line.trim())?.slice(1) ?? []),
	) as Record<string, string | undefined>;
	if (found.os !== "Linux")
		throw new Error(
			`${name} runs ${found.os || "an unknown system"}. A remote host needs Linux.`,
		);
	if (found.root === "yes") return { user: odinUser, adminUser: login };
	if (found.home !== `/home/${login}`)
		throw new Error(
			`${login}'s home on ${name} is ${found.home}. Without passwordless sudo, Odin needs it at /home/${login}.`,
		);
	const missing = (tools: string[]) =>
		tools.filter((tool) => (found[tool] ?? "missing") === "missing");
	const command = (tools: string[]) =>
		`sudo ${found.install ?? "apt-get"} install -y ${tools.join(" ")}`;
	const needed = missing(["tmux", "git", "curl", "python3"]);
	if (needed.length)
		throw new Error(
			`${login} has no passwordless sudo on ${name}, and ${needed.join(", ")} ${needed.length === 1 ? "is" : "are"} missing there. Ask its administrator to run: ${command(needed)}. Then add it again.`,
		);
	const wanted = missing(["ffmpeg"]);
	return {
		user: login,
		...(wanted.length && {
			advice: `Ask its administrator to run: ${command(wanted)}. Sessions start without it, but can't work with video.`,
		}),
	};
}

/** Logs in to a machine as `host.user` and plans its setup. */
export async function inspectSshHost(
	host: Host,
	odinUser: string,
): Promise<SshHostPlan> {
	const client = await host.connect();
	try {
		return sshHostPlan(
			await runOnHost(client, "bash -s", INSPECT_SCRIPT),
			host.name || host.instanceId,
			host.user,
			odinUser,
		);
	} finally {
		client.end();
	}
}
