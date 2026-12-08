import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type ConnectConfig, utils } from "ssh2";
import { ODIN_HOME_DIR } from "../app-environment";

/**
 * A host reached straight over SSH (a machine on the user's network, no AWS):
 * the user's own login. The ssh-agent's keys are offered first, then the first
 * of ~/.ssh/id_ed25519, id_ecdsa and id_rsa that needs no passphrase. The
 * host's key is pinned the first time it is seen (a new host's fingerprint is
 * trusted once, like ssh's accept-new) and a changed key is refused.
 */

/** The login settings that make a host a direct one: its address (and SSH port). */
export interface LanTarget {
	address?: string | null;
	port?: number | null;
	user: string;
}

/** True for a host reached by address instead of through AWS. */
export const isLanHost = (host: { address?: string | null }): boolean =>
	Boolean(host.address);

const KEY_FILES = ["id_ed25519", "id_ecdsa", "id_rsa"];
const WINDOWS_AGENT_PIPE = "\\\\.\\pipe\\openssh-ssh-agent";

const knownHostsFile = () => path.join(ODIN_HOME_DIR, "lan-known-hosts.json");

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

/** The first default private key that parses without a passphrase, or undefined. */
function defaultPrivateKey(): Buffer | undefined {
	for (const name of KEY_FILES) {
		try {
			const key = fs.readFileSync(path.join(os.homedir(), ".ssh", name));
			if (!(utils.parseKey(key) instanceof Error)) return key;
		} catch {
			// no such key
		}
	}
	return undefined;
}

function agentSocket(): string | undefined {
	if (process.env.SSH_AUTH_SOCK) return process.env.SSH_AUTH_SOCK;
	return process.platform === "win32" && fs.existsSync(WINDOWS_AGENT_PIPE)
		? WINDOWS_AGENT_PIPE
		: undefined;
}

/** What ssh2's `connect` takes to log in to a direct host. */
export function lanConnectConfig(host: LanTarget): ConnectConfig {
	const port = host.port || 22;
	const id = `${host.address}:${port}`;
	return {
		host: host.address ?? undefined,
		port,
		username: host.user,
		agent: agentSocket(),
		privateKey: defaultPrivateKey(),
		hostHash: "sha256",
		hostVerifier: (hash: string) => trustHostKey(id, hash),
	};
}

/** A stable id for a direct host: Odin keys its settings, load and tokens by host id. */
export const lanHostId = (address: string, port?: number | null): string =>
	`ssh-${createHash("sha1")
		.update(`${address}:${port || 22}`)
		.digest("hex")
		.slice(0, 10)}`;

/** Said when a direct host refuses every key Odin could offer. */
export const LAN_LOGIN_HELP =
	"Odin offers your ssh-agent's keys and an unprotected ~/.ssh/id_ed25519, id_ecdsa or id_rsa. Add the key to the host's authorized_keys, or load it into your ssh-agent.";
