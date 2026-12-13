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
}

/** The kind of `host`. Every host is an EC2 instance. */
export function hostKind(_host: HostLogin): HostKind {
	return awsHost;
}
