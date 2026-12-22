import { AwsHost } from "./aws-host";
import type { Host } from "./host-base";
import type { HostLogin } from "./ssh";

/**
 * The host behind `data`, as its kind: the one place a kind is chosen. AWS
 * is the only kind, so it is always an AwsHost. The object's own fields are
 * `data`'s, so JSON and copies of it are `data`.
 */
export function hostFrom<D extends HostLogin>(data: D): Host<D> {
	return Object.assign(new AwsHost(), data);
}
