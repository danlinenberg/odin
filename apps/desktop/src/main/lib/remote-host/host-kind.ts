import { AwsHost } from "./aws-host";
import type { Host } from "./host-base";
import type { HostLogin } from "./ssh";
import { SshHost } from "./ssh-host";

/**
 * The host behind `data`, as its kind: the one place a kind is chosen. A host
 * with an address is reached over SSH, any other is an EC2 instance. The
 * object's own fields are `data`'s, so JSON and copies of it are `data`.
 */
export function hostFrom<D extends HostLogin>(data: D): Host<D> {
	return Object.assign(data.address ? new SshHost() : new AwsHost(), data);
}
