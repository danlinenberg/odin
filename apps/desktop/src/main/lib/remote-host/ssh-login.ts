import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { type ConnectConfig, utils } from "ssh2";
import { ODIN_HOME_DIR } from "../app-environment";
import type { HostLogin } from "./ssh";

/**
 * The login to a host reached over SSH (SshHost), no AWS:
 * the user's own login. The ssh-agent's keys are offered first, then the first
 * of ~/.ssh/id_ed25519, id_ecdsa and id_rsa that needs no passphrase. The
 * host's key is pinned the first time it is seen (a new host's fingerprint is
 * trusted once, like ssh's accept-new) and a changed key is refused.
 */

const KEY_FILES = ["id_ed25519", "id_ecdsa", "id_rsa"];
const WINDOWS_AGENT_PIPE = "\\\\.\\pipe\\openssh-ssh-agent";

const knownHostsFile = () => path.join(ODIN_HOME_DIR, "ssh-known-hosts.json");

function readKnown(): Record<string, string> {
	try {
		return JSON.parse(fs.readFileSync(knownHostsFile(), "utf8"));
	} catch {
		return {};
	}
}

/** Pins `fingerprint` for `id` when it is new; false when `id` has another one pinned. */
export function trustHostKey(id: string, fingerprint: string): boolean {
	const known = readKnown();
	if (known[id]) return known[id] === fingerprint;
	fs.mkdirSync(ODIN_HOME_DIR, { recursive: true });
	fs.writeFileSync(
		knownHostsFile(),
		JSON.stringify({ ...known, [id]: fingerprint }, null, 2),
		{ mode: 0o600 },
	);
	return true;
}

/** Unpins a host the user removed, so the machine can come back with a new key. */
export async function forgetHostKey(host: HostLogin): Promise<void> {
	const { [(await endpoint(host)).id]: _, ...rest } = readKnown();
	if (fs.existsSync(knownHostsFile()))
		fs.writeFileSync(knownHostsFile(), JSON.stringify(rest, null, 2), {
			mode: 0o600,
		});
}

/** The first of these private key files that parses without a passphrase, or undefined. */
function readableKey(files: string[]): Buffer | undefined {
	for (const file of files) {
		try {
			const key = fs.readFileSync(file);
			if (!(utils.parseKey(key) instanceof Error)) return key;
		} catch {
			// no such key
		}
	}
	return undefined;
}

const homePath = (file: string) =>
	file.startsWith("~") ? path.join(os.homedir(), file.slice(1)) : file;

/** What `ssh -G` prints for a host: the name, user, port and key files its ssh config gives it. */
export interface SshSettings {
	hostname?: string;
	user?: string;
	port?: number;
	identityFiles: string[];
	proxied: boolean;
}

export function parseSshG(output: string): SshSettings {
	const settings: SshSettings = { identityFiles: [], proxied: false };
	for (const line of output.split(/\r?\n/)) {
		const [key, ...rest] = line.trim().split(/\s+/);
		const value = rest.join(" ");
		if (!value) continue;
		if (key === "hostname") settings.hostname = value;
		else if (key === "user") settings.user = value;
		else if (key === "port") settings.port = Number.parseInt(value, 10);
		else if (key === "identityfile")
			settings.identityFiles.push(homePath(value));
		else if (
			(key === "proxyjump" || key === "proxycommand") &&
			value !== "none"
		)
			settings.proxied = true;
	}
	return settings;
}

/**
 * What the user's own ssh would use for this name: a Host alias from
 * ~/.ssh/config (`ssh build-box`) gives its HostName, User, Port and
 * IdentityFile. A machine ssh can't be run for gives no settings.
 */
export async function sshSettings(name: string): Promise<SshSettings | null> {
	try {
		const { stdout } = await promisify(execFile)("ssh", ["-G", "--", name], {
			timeout: 5_000,
			windowsHide: true,
		});
		return parseSshG(stdout);
	} catch {
		return null;
	}
}

function agentSocket(): string | undefined {
	if (process.env.SSH_AUTH_SOCK) return process.env.SSH_AUTH_SOCK;
	return process.platform === "win32" && fs.existsSync(WINDOWS_AGENT_PIPE)
		? WINDOWS_AGENT_PIPE
		: undefined;
}

/** Where the host is: its address and port, a name from ~/.ssh/config resolved. */
async function endpoint(host: HostLogin) {
	const alias = host.address ? await sshSettings(host.address) : null;
	const port = host.port || alias?.port || 22;
	const address = alias?.hostname || host.address || undefined;
	return { alias, port, address, id: `${address}:${port}` };
}

/** What ssh2's `connect` takes to log in to an SSH host. */
export async function sshConnectConfig(
	host: HostLogin,
): Promise<ConnectConfig> {
	const { alias, port, address, id } = await endpoint(host);
	if (alias?.proxied)
		throw new Error(
			`${host.address} goes through a ProxyJump or ProxyCommand in your ssh config, which Odin does not follow yet.`,
		);
	return {
		host: address,
		port,
		username: host.user,
		agent: agentSocket(),
		privateKey: readableKey([
			...(alias?.identityFiles ?? []),
			...KEY_FILES.map((name) => path.join(os.homedir(), ".ssh", name)),
		]),
		hostHash: "sha256",
		hostVerifier: (hash: string) => trustHostKey(id, hash),
	};
}

/** Said when an SSH host refuses every key Odin could offer. */
export const SSH_LOGIN_HELP =
	"Odin offers your ssh-agent's keys and an unprotected ~/.ssh/id_ed25519, id_ecdsa or id_rsa. Add the key to the host's authorized_keys, or load it into your ssh-agent.";
