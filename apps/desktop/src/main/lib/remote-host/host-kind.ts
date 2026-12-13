import { AwsHost } from "./aws-host";
import type { Host } from "./host-base";
import type { HostLogin } from "./ssh";

/**
 * The host behind `data`, as its kind. Every host is an EC2 instance. The
 * object's own fields are `data`'s, so JSON and copies of it are `data`.
 */
export function remoteHost<D extends HostLogin>(data: D): Host<D> {
	return Object.assign(new AwsHost(), data);
}
