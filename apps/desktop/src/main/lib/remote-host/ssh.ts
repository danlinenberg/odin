import { Client, utils } from "ssh2";
import { isLanHost, LAN_LOGIN_HELP, lanConnectConfig } from "./lan-login";
import { keyRefused, openSsmStream, pushOneTimeKey } from "./ssm";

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
	/** Set for a host reached straight over SSH instead of through AWS (lan-login). */
	address?: string | null;
	/** That host's SSH port; 22 when unset. */
	port?: number | null;
	/** The Linux user sessions run as: this Odin user's own on the host. */
	user: string;
	/** The instance's own login, with sudo (ubuntu), for root's work. Unset: `user`, from when users shared one login. */
	adminUser?: string | null;
}

/** The same host, logged in as its admin login. */
export const adminLogin = (host: HostLogin): HostLogin => ({
	...host,
	user: host.adminUser || host.user,
});

/**
 * An SSH connection to the host over SSM, with a one-time key. A host too busy
 * to finish the handshake in time gets two more tries, 10s apart.
 */
export async function connectHost(host: HostLogin): Promise<Client> {
	if (isLanHost(host)) return connectLan(host);
	for (let attempt = 1; ; attempt++) {
		try {
			return await connectOnce(host);
		} catch (err) {
			if (keyRefused(err)) return await connectOnce(host, { overSsm: true });
			const level = (err as { level?: string }).level;
			const handshake = level === "client-timeout" || level === "client-socket";
			if (!handshake || attempt === 3) throw err;
			await new Promise((resolve) => setTimeout(resolve, 10_000));
		}
	}
}

/** An SSH connection straight to a host on the user's network. */
export async function connectLan(host: HostLogin): Promise<Client> {
	const client = new Client();
	const config = await lanConnectConfig(host);
	await new Promise<void>((resolve, reject) => {
		client.once("ready", resolve).on("error", (err) => {
			reject(
				keyRefused(err)
					? new Error(`${host.address} refused the login. ${LAN_LOGIN_HELP}`)
					: err,
			);
		});
		client.connect({
			...config,
			readyTimeout: 20_000,
			keepaliveInterval: 10_000,
			keepaliveCountMax: 3,
		});
	});
	return client;
}

async function connectOnce(
	host: HostLogin,
	{ overSsm = false }: { overSsm?: boolean } = {},
): Promise<Client> {
	const target = {
		instanceId: host.instanceId,
		name: host.name,
		profile: host.profile,
		region: host.region,
	};
	const key = loginKeyPair();
	// An Instance Connect key lasts 60s, so it goes once the stream is open;
	// the SSM one lasts 3 minutes and goes first.
	if (overSsm)
		await pushOneTimeKey(target, host.user, key.public, { overSsm: true });
	const sock = await openSsmStream(target);
	if (!overSsm)
		await pushOneTimeKey(target, host.user, key.public).catch(
			(err: unknown) => {
				sock.destroy();
				throw err;
			},
		);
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
			username: host.user,
			privateKey: key.private,
			readyTimeout: 60_000,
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
				.on("close", (code: number) =>
					code === 0 || code === undefined
						? resolve(out.trim())
						: reject(new Error(errors.trim() || `exit ${code}`)),
				);
			stream.stderr.on("data", (chunk: Buffer) => {
				errors += chunk;
			});
			stream.end(input);
		}),
	);
}

/** How long a file-copy connection stays open after its last copy. */
const KEEP_MS = 3 * 60_000;

type Kept = {
	ready: Promise<{ client: Client; sftp: import("ssh2").SFTPWrapper }>;
	timer?: ReturnType<typeof setTimeout>;
};
const kept = new Map<string, Kept>();

function forget(key: string, entry: Kept): void {
	clearTimeout(entry.timer);
	if (kept.get(key) === entry) kept.delete(key);
}

/** The open SFTP connection to this host and login, or a new one. */
function sftpSession(host: HostLogin): { entry: Kept; reused: boolean } {
	const key = `${host.instanceId}:${host.user}`;
	const hit = kept.get(key);
	if (hit) return { entry: hit, reused: true };
	const entry: Kept = {
		ready: (async () => {
			const client = await connectHost(host);
			client
				.on("close", () => forget(key, entry))
				.on("error", () => forget(key, entry));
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
	host: HostLogin,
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
	host: HostLogin,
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
	host: HostLogin,
	remote: string,
	local: string,
): Promise<void> {
	return withSftp(host, (sftp) =>
		unlessStalled((step, done) => sftp.fastGet(remote, local, { step }, done)),
	);
}
