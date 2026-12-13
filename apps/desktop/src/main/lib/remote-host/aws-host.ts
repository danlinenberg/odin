import { Client } from "ssh2";
import { canRebootInstance, rebootInstance } from "./aws-instances";
import type { RemoteHost } from "./host-kind";
import { type HostLogin, loginKeyPair } from "./ssh";
import { keyRefused, openSsmLogin } from "./ssm";

/** A host that is an EC2 instance, reached over SSM with a one-time key. */
export class AwsHost implements RemoteHost {
	readonly ownsAccount = true;
	constructor(readonly login: HostLogin) {}
	connect(): Promise<Client> {
		return connectAws(this.login);
	}
	mayReboot(): Promise<boolean> {
		return canRebootInstance(this.login, this.login.instanceId);
	}
	reboot(): Promise<void> {
		return rebootInstance(this.login, this.login.instanceId);
	}
}

/**
 * An SSH connection to the host over SSM, with a one-time key. A host too busy
 * to finish the handshake in time gets two more tries, 10s apart.
 */
async function connectAws(host: HostLogin): Promise<Client> {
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
	const sock = await openSsmLogin(target, host.user, key.public, { overSsm });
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
