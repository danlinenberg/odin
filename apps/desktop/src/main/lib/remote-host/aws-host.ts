import type { Duplex } from "node:stream";
import { EC2Client, RebootInstancesCommand } from "@aws-sdk/client-ec2";
import { Client } from "ssh2";
import { RemoteHost } from "./host-base";
import { loginKeyPair } from "./ssh";
import { awsClientConfig, keyRefused, openSsmLogin } from "./ssm";

/** A host that is an EC2 instance, reached over SSM with a one-time key. */
export class AwsHost extends RemoteHost {
	get ownsAccount(): boolean {
		return true;
	}
	connect(): Promise<Client> {
		return connectAws(this);
	}
	/**
	 * The one-time key goes over SSM: it lasts 3 minutes and needs no lookup
	 * on the host, so it is there whatever the host's Instance Connect setup.
	 */
	tunnel(publicKey: string): Promise<Duplex> {
		return openSsmLogin(this.ssmTarget, this.user, publicKey, {
			overSsm: true,
		});
	}
	/**
	 * A dry run, nothing reboots: AWS answers DryRunOperation when it would
	 * have allowed it. Anything else (not allowed, signed out, no network)
	 * counts as no, so Odin offers Reboot only to a role that can use it - on
	 * a shared host, its administrators.
	 */
	async mayReboot(): Promise<boolean> {
		try {
			await this.ec2().send(
				new RebootInstancesCommand({
					InstanceIds: [this.instanceId],
					DryRun: true,
				}),
			);
			return false;
		} catch (err) {
			return (err as { name?: string }).name === "DryRunOperation";
		}
	}
	async reboot(): Promise<void> {
		await this.ec2().send(
			new RebootInstancesCommand({ InstanceIds: [this.instanceId] }),
		);
	}

	/** The instance, as SSM's calls take it. */
	get ssmTarget() {
		return {
			instanceId: this.instanceId,
			name: this.name,
			profile: this.profile,
			region: this.region,
		};
	}
	private ec2(): EC2Client {
		return new EC2Client(awsClientConfig(this));
	}
}

/**
 * An SSH connection to the host over SSM, with a one-time key. A host too busy
 * to finish the handshake in time gets two more tries, 10s apart.
 */
async function connectAws(host: AwsHost): Promise<Client> {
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
	host: AwsHost,
	{ overSsm = false }: { overSsm?: boolean } = {},
): Promise<Client> {
	const key = loginKeyPair();
	const sock = await openSsmLogin(host.ssmTarget, host.user, key.public, {
		overSsm,
	});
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
