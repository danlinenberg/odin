import type { Duplex } from "node:stream";
import { EC2Client, RebootInstancesCommand } from "@aws-sdk/client-ec2";
import {
	GetCommandInvocationCommand,
	SendCommandCommand,
	SSMClient,
} from "@aws-sdk/client-ssm";
import { hostLoadCommand } from "shared/host-load";
import type { Client } from "ssh2";
import { RemoteHost } from "./host-base";
import { homePath } from "./session";
import { login, loginKeyPair } from "./ssh";
import { awsClientConfig, keyRefused, openSsmLogin } from "./ssm";

/** A host that is an EC2 instance, reached over SSM with a one-time key. */
export class AwsHost extends RemoteHost {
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

	/** As root through SSM, which must see the host online. */
	async setUp(script: string, sleep = delay): Promise<string> {
		const ssm = new SSMClient(awsClientConfig(this));
		const sent = await ssm.send(
			new SendCommandCommand({
				InstanceIds: [this.instanceId],
				DocumentName: "AWS-RunShellScript",
				Comment: "Odin: set up for sessions",
				TimeoutSeconds: 600,
				Parameters: { commands: [script] },
			}),
		);
		const commandId = sent.Command?.CommandId;
		if (!commandId) throw new Error("SSM did not accept the setup.");
		for (let attempt = 0; attempt < 300; attempt++) {
			await sleep(2_000);
			const result = await ssm
				.send(
					new GetCommandInvocationCommand({
						CommandId: commandId,
						InstanceId: this.instanceId,
					}),
				)
				.catch(() => null);
			if (
				!result ||
				["Pending", "InProgress", "Delayed"].includes(result.Status ?? "")
			)
				continue;
			if (result.Status !== "Success")
				throw new Error(
					`Setup ended as ${result.Status}: ${(result.StandardErrorContent ?? "").slice(-300)}`,
				);
			return result.StandardOutputContent ?? "";
		}
		throw new Error("Setup did not finish in 10 minutes.");
	}
	async up(): Promise<boolean> {
		// Loaded here: aws-instances imports the kinds.
		const { hostUp } = await import("./aws-instances");
		return hostUp(
			{ profile: this.profile ?? undefined, region: this.region ?? undefined },
			this.instanceId,
		);
	}
	get loadCommand() {
		return hostLoadCommand(false, homePath(this.reposRoot ?? "~/repos"));
	}
	get adminHelp() {
		return "ask an administrator to give your AWS role the permissions in docs/remote-host.md (Who can use a host), ssm:SendCommand on the host among them.";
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

const delay = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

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
	return login(sock, host.user, key.private);
}
