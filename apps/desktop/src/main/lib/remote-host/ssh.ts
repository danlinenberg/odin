import type { Duplex } from "node:stream";
import { Client, utils } from "ssh2";
import type { Host } from "./host-base";

/**
 * An ed25519 key pair ssh2 can sign with. Now and then ssh2 can't parse a
 * key it just generated ("Malformed OpenSSH private key"), which failed the
 * login and, for a host no session reports load for, every load probe: the
 * cluster then never picked that host. Make another until one parses.
 */
export function loginKeyPair(
	options?: Parameters<typeof utils.generateKeyPairSync>[1],
): { private: string; public: string } {
	for (let tries = 0; ; tries++) {
		const key = options
			? utils.generateKeyPairSync("ed25519", options)
			: utils.generateKeyPairSync("ed25519");
		if (!(utils.parseKey(key.private) instanceof Error) || tries >= 9)
			return key;
	}
}

export interface HostLogin {
	instanceId: string;
	/** The host's name in Odin, shown to the user instead of the id. */
	name?: string | null;
	profile?: string | null;
	region?: string | null;
	/** Set for a host reached over SSH instead of through AWS (SshHost). */
	address?: string | null;
	/** That host's SSH port; 22 when unset. */
	port?: number | null;
	/** The Linux user sessions run as: this Odin user's own on the host. */
	user: string;
	/** The instance's own login, with sudo (ubuntu), for root's work. Unset: `user`, from when users shared one login. */
	adminUser?: string | null;
}

/**
 * Logs in over an open stream. A connection that dies without a word (the
 * computer slept, the network changed) never errors by itself, and every
 * command on it hung for good: the keepalive drops it after about a minute.
 */
export async function login(
	sock: Duplex,
	username: string,
	privateKey: string,
	keepaliveInterval = 15_000,
): Promise<Client> {
	const client = new Client();
	await new Promise<void>((resolve, reject) => {
		// Not once: a handshake timeout emits an error, then the SSM socket's
		// abort emits another, and an unheard one crashes the app.
		client.once("ready", resolve).on("error", (err) => {
			// A failed handshake leaves the SSM plugin running otherwise.
			sock.destroy();
			reject(err);
		});
		client.connect({
			sock,
			username,
			privateKey,
			readyTimeout: 60_000,
			keepaliveInterval,
			keepaliveCountMax: 4,
		});
	});
	return client;
}

/** Runs a command on the host, `input` on its stdin; its stdout, or an error with its stderr. */
export function runOnHost(
	client: Client,
	command: string,
	input = "",
): Promise<string> {
	return new Promise((resolve, reject) =>
		client.exec(command, (err, stream) => {
			if (err) return reject(err);
			let out = "";
			let errors = "";
			stream
				.on("data", (chunk: Buffer) => {
					out += chunk;
				})
				// No code: the connection dropped before the command ended.
				.on("close", (code?: number | null) =>
					code === 0
						? resolve(out.trim())
						: reject(
								new Error(
									errors.trim() ||
										(code === undefined
											? "The connection to the host dropped"
											: `exit ${code}`),
								),
							),
				);
			stream.stderr.on("data", (chunk: Buffer) => {
				errors += chunk;
			});
			stream.end(input);
		}),
	);
}

/** A login still not through after this long gets another one beside it. */
const HEDGE_MS = 10_000;

/**
 * The first of up to `max` tries at `open` to come through, a new one
 * starting each `after` ms while none has; the rest are closed as they land.
 * One login that hung held every message with an attachment for minutes: its
 * handshake timed out after 60s, three times over, and the retry did it again,
 * while a new login went straight through. A failure with no other try running
 * is final (an expired sign-in fails the same way each time).
 */
export function soonest<T>(
	open: () => Promise<T>,
	close: (late: T) => void,
	after = HEDGE_MS,
	max = 3,
): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		let started = 0;
		let running = 0;
		let settled = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const start = () => {
			started++;
			running++;
			if (started < max) timer = setTimeout(start, after);
			open().then(
				(value) => {
					if (settled) return close(value);
					settled = true;
					clearTimeout(timer);
					resolve(value);
				},
				(err: unknown) => {
					running--;
					if (settled || running > 0) return;
					settled = true;
					clearTimeout(timer);
					reject(err);
				},
			);
		};
		start();
	});
}

/** How long a file-copy connection stays open after its last copy. */
const KEEP_MS = 3 * 60_000;

type Sftp = { client: Client; sftp: import("ssh2").SFTPWrapper };

async function openSftp(host: Host): Promise<Sftp> {
	const client = await host.connect();
	try {
		await runOnHost(client, "mkdir -p ~/.odin/files");
		const sftp = await new Promise<import("ssh2").SFTPWrapper>(
			(resolve, reject) =>
				client.sftp((err, s) => (err ? reject(err) : resolve(s))),
		);
		return { client, sftp };
	} catch (error) {
		client.end();
		throw error;
	}
}

type Kept = {
	ready: Promise<Sftp>;
	timer?: ReturnType<typeof setTimeout>;
};
const kept = new Map<string, Kept>();

function forget(key: string, entry: Kept): void {
	clearTimeout(entry.timer);
	if (kept.get(key) === entry) kept.delete(key);
}

/** The open SFTP connection to this host and login, or a new one. */
function sftpSession(host: Host): { entry: Kept; reused: boolean } {
	const key = `${host.instanceId}:${host.user}`;
	const hit = kept.get(key);
	if (hit) return { entry: hit, reused: true };
	const entry: Kept = {
		ready: (async () => {
			const opened = await soonest(
				() => openSftp(host),
				({ client }) => client.end(),
			);
			opened.client
				.on("close", () => forget(key, entry))
				.on("error", () => forget(key, entry));
			return opened;
		})(),
	};
	entry.ready.catch(() => forget(key, entry));
	kept.set(key, entry);
	return { entry, reused: false };
}

/**
 * Runs `work` on the kept SFTP connection to this host and login. A
 * connection takes seconds to open - a one-time key, an SSM session, the SSH
 * handshake - and a chat message with a screenshot paid all of it every time.
 * So the connection stays open a few minutes after its last use; one that died
 * meanwhile is opened again once.
 */
async function withSftp(
	host: Host,
	work: (sftp: import("ssh2").SFTPWrapper) => Promise<void>,
): Promise<void> {
	const key = `${host.instanceId}:${host.user}`;
	for (;;) {
		const { entry, reused } = sftpSession(host);
		clearTimeout(entry.timer);
		try {
			const { client, sftp } = await entry.ready;
			await work(sftp);
			entry.timer = setTimeout(() => {
				forget(key, entry);
				client.end();
			}, KEEP_MS);
			entry.timer.unref?.();
			return;
		} catch (error) {
			forget(key, entry);
			void entry.ready.then(({ client }) => client.end()).catch(() => {});
			if (!reused) throw error;
		}
	}
}

/** A copy that moved no bytes for this long is on a dead connection. */
const STALL_MS = 30_000;

/**
 * Runs one SFTP copy, failing it when no bytes move for `ms`. A kept
 * connection that died without a word (the computer slept, the network
 * changed) never answers and never errors: the copy hung for good, and so did
 * every later one, since the dead connection stayed the kept one. A message
 * with an attachment then never reached its session. Failing it has
 * `withSftp` drop the connection and copy again on a new one.
 */
export function unlessStalled(
	copy: (step: () => void, done: (err?: Error | null) => void) => void,
	ms = STALL_MS,
): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		const stalled = () =>
			reject(new Error("The copy to or from the host stopped moving"));
		let timer = setTimeout(stalled, ms);
		copy(
			() => {
				clearTimeout(timer);
				timer = setTimeout(stalled, ms);
			},
			(err) => {
				clearTimeout(timer);
				if (err) reject(err);
				else resolve();
			},
		);
	});
}

/** Copies laptop files to the host over SFTP (paths relative to the login user's home). */
export function copyFilesToHost(
	host: Host,
	files: { local: string; remote: string }[],
): Promise<void> {
	return withSftp(host, async (sftp) => {
		for (const file of files)
			await unlessStalled((step, done) =>
				sftp.fastPut(file.local, file.remote, { step }, done),
			);
	});
}

/**
 * Copies one host file to this computer over SFTP. `remote` is absolute or
 * relative to the login user's home. A missing file or a folder fails with
 * the host's own error.
 */
export function copyFileFromHost(
	host: Host,
	remote: string,
	local: string,
): Promise<void> {
	return withSftp(host, (sftp) =>
		unlessStalled((step, done) => sftp.fastGet(remote, local, { step }, done)),
	);
}
