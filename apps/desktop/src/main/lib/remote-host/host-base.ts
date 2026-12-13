import type { Client } from "ssh2";
import type { HostLogin } from "./ssh";

/**
 * A host Odin runs sessions on: its data (the fields of the host as Odin's
 * config and a session's spec keep it) and what its kind does with it. Made
 * where that data is read (remoteHost); written back, it is plain data again:
 * a copy (`{ ...host }`) or JSON keeps the fields and none of the methods.
 * Everything after the login - commands, tmux, file copies - is plain SSH,
 * shared by every kind.
 */
export abstract class RemoteHost implements HostLogin {
	declare instanceId: string;
	declare name?: string | null;
	declare profile?: string | null;
	declare region?: string | null;
	declare user: string;
	declare adminUser?: string | null;

	/**
	 * Odin set up this account, so it may change how the account is set up:
	 * its gh and git config, its Claude settings and sign-in, services and
	 * runners, and cleanup of old worktrees. False: Odin only adds to what is
	 * there - its own files under ~/.odin, tmux sessions, worktrees in the
	 * repos folder, and its own sessions' environment.
	 */
	abstract get ownsAccount(): boolean;
	/** A logged-in SSH connection to the host, as `user`. */
	abstract connect(): Promise<Client>;
	/** Whether this user may reboot the host: only then is Reboot offered. */
	abstract mayReboot(): Promise<boolean>;
	abstract reboot(): Promise<void>;

	/** Throws when Odin may only add to this host, since `what` changes its setup. */
	needsOwnedAccount(what: string): void {
		if (!this.ownsAccount)
			throw new Error(
				`${what} changes how ${this.name || this.instanceId} is set up, which Odin does only on a host it set up.`,
			);
	}

	/** The same host, logged in as its admin login (sudo), for root's work. */
	asAdmin(): this {
		return Object.assign(Object.create(Object.getPrototypeOf(this)), this, {
			user: this.adminUser || this.user,
		});
	}
}

/** A host's data with its kind's methods. */
export type Host<D extends HostLogin = HostLogin> = D & RemoteHost;
