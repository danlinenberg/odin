import type { Client } from "ssh2";
import { awsHost } from "./aws-host";
import type { HostLogin } from "./ssh";

/**
 * How Odin reaches and manages one kind of host. Everything after the login -
 * commands, tmux, file copies - is plain SSH, shared by every kind.
 */
export interface HostKind {
	/** A logged-in SSH connection to the host, as `host.user`. */
	connect(host: HostLogin): Promise<Client>;
	/** Whether this user may reboot the host: only then is Reboot offered. */
	mayReboot(host: HostLogin): Promise<boolean>;
	reboot(host: HostLogin): Promise<void>;
	/**
	 * Odin set up this account, so it may change how the account is set up:
	 * its gh and git config, its Claude settings and sign-in, services and
	 * runners, and cleanup of old worktrees. False: Odin only adds to what is
	 * there - its own files under ~/.odin, tmux sessions, worktrees in the
	 * repos folder, and its own sessions' environment.
	 */
	ownsAccount: boolean;
}

/** The kind of `host`. Every host is an EC2 instance. */
export function hostKind(_host: HostLogin): HostKind {
	return awsHost;
}

/** Whether Odin may change `host`'s setup, not only add to it (HostKind.ownsAccount). */
export function ownsAccount(host: HostLogin): boolean {
	return hostKind(host).ownsAccount;
}

/** Throws when Odin may only add to `host`, since `what` changes its setup. */
export function needsOwnedAccount(host: HostLogin, what: string): void {
	if (!ownsAccount(host))
		throw new Error(
			`${what} changes how ${host.name || host.instanceId} is set up, which Odin does only on a host it set up.`,
		);
}
