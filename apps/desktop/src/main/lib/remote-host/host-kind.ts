import type { Client } from "ssh2";
import { AwsHost } from "./aws-host";
import type { HostLogin } from "./ssh";

/**
 * A host as its kind reaches and manages it. Made from the host's data where
 * it is used, never stored: that data stays plain JSON in Odin's config and in
 * a session's spec. Everything after the login - commands, tmux, file copies -
 * is plain SSH, shared by every kind.
 */
export interface RemoteHost {
	readonly login: HostLogin;
	/**
	 * Odin set up this account, so it may change how the account is set up:
	 * its gh and git config, its Claude settings and sign-in, services and
	 * runners, and cleanup of old worktrees. False: Odin only adds to what is
	 * there - its own files under ~/.odin, tmux sessions, worktrees in the
	 * repos folder, and its own sessions' environment.
	 */
	readonly ownsAccount: boolean;
	/** A logged-in SSH connection to the host, as `login.user`. */
	connect(): Promise<Client>;
	/** Whether this user may reboot the host: only then is Reboot offered. */
	mayReboot(): Promise<boolean>;
	reboot(): Promise<void>;
}

/** The host behind `login`, as its kind. Every host is an EC2 instance. */
export function remoteHost(login: HostLogin): RemoteHost {
	return new AwsHost(login);
}

/** Throws when Odin may only add to `login`'s host, since `what` changes its setup. */
export function needsOwnedAccount(login: HostLogin, what: string): void {
	if (!remoteHost(login).ownsAccount)
		throw new Error(
			`${what} changes how ${login.name || login.instanceId} is set up, which Odin does only on a host it set up.`,
		);
}
