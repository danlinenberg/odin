import type { Duplex } from "node:stream";
import type { Client } from "ssh2";
import type { HostLogin } from "./ssh";

/**
 * A host Odin runs sessions on: its data (the fields of the host as Odin's
 * config and a session's spec keep it) and what its kind does with it. Made
 * where that data is read (hostFrom); written back, it is plain data again:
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
	declare address?: string | null;
	declare port?: number | null;
	/** Where the host keeps its clones; ~/repos when unset. */
	declare reposRoot?: string;

	/** A logged-in SSH connection to the host, as `user`. */
	abstract connect(): Promise<Client>;
	/**
	 * A stream to the host's SSH server that `publicKey` may log in through
	 * as `user`: what an outside ssh client (VS Code) connects over.
	 */
	abstract tunnel(publicKey: string): Promise<Duplex>;
	/** Whether this user may reboot the host: only then is Reboot offered. */
	abstract mayReboot(): Promise<boolean>;
	abstract reboot(): Promise<void>;
	/**
	 * Runs a setup script on the host as root (as `user` without root, see
	 * hasRoot) and returns its stdout. `sleep` is for tests.
	 */
	abstract setUp(
		script: string,
		sleep?: (ms: number) => Promise<void>,
	): Promise<string>;
	/** Whether the host can take a session now; false is a firm no, no answer throws. */
	abstract up(): Promise<boolean>;
	/** The command whose output parseHostLoad reads (shared/host-load). */
	abstract get loadCommand(): string;
	/** Who fixes what Odin may not do on this host, to end a sentence with. */
	abstract get adminHelp(): string;

	/**
	 * Whether Odin has root there. Without it, setup stays inside the user's
	 * own account and Odin's service runs as that user.
	 */
	get hasRoot(): boolean {
		return true;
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
