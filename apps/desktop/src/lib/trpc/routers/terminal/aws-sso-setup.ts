import { appendFile, mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { AwsKeys } from "main/lib/remote-host/ssm";
import {
	deviceSignIn,
	parseIni,
	type SsoConfig,
	ssoCacheFile,
} from "./aws-sso";

/**
 * The first AWS sign-in on a computer with no AWS config, what `aws configure
 * sso` does: sign in to the company's access portal, pick an account and a
 * role there, and write them down as a profile.
 */

export interface AwsRole {
	accountId: string;
	accountName: string;
	roleName: string;
}

const configFile = (home: string) =>
	process.env.AWS_CONFIG_FILE ?? join(home, ".aws", "config");

const readConfig = (home: string) =>
	readFile(configFile(home), "utf8").catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return "";
		throw error;
	});

export function freeName(config: string): string {
	const sections = parseIni(config);
	for (let n = 1; ; n++) {
		const name = n === 1 ? "odin" : `odin-${n}`;
		if (!sections[`profile ${name}`] && !sections[`sso-session ${name}`])
			return name;
	}
}

async function askPortal<T>(
	{ region }: SsoConfig,
	token: string,
	path: string,
	params: Record<string, string>,
): Promise<T> {
	const url = new URL(`https://portal.sso.${region}.amazonaws.com/${path}`);
	for (const [name, value] of Object.entries(params))
		url.searchParams.set(name, value);
	const res = await fetch(url, {
		headers: { "x-amz-sso_bearer_token": token },
	});
	if (!res.ok) throw new Error(`AWS answered ${res.status} for ${path}`);
	return (await res.json()) as T;
}

async function listAll<T>(
	sso: SsoConfig,
	token: string,
	path: string,
	key: string,
	params: Record<string, string> = {},
): Promise<T[]> {
	const found: T[] = [];
	let next: string | undefined;
	do {
		const page = await askPortal<
			Record<string, T[] | undefined> & { nextToken?: string | null }
		>(sso, token, path, {
			...params,
			max_result: "100",
			...(next && { next_token: next }),
		});
		found.push(...(page[key] ?? []));
		next = page.nextToken ?? undefined;
	} while (next);
	return found;
}

export async function listRoles(
	sso: SsoConfig,
	token: string,
): Promise<AwsRole[]> {
	const accounts = await listAll<{ accountId: string; accountName?: string }>(
		sso,
		token,
		"assignment/accounts",
		"accountList",
	);
	const roles: AwsRole[] = [];
	// One account at a time: the portal throttles a burst.
	for (const { accountId, accountName } of accounts)
		for (const { roleName } of await listAll<{ roleName: string }>(
			sso,
			token,
			"assignment/roles",
			"roleList",
			{ account_id: accountId },
		))
			roles.push({
				accountId,
				accountName: accountName ?? accountId,
				roleName,
			});
	return roles;
}

export async function addProfile(
	sso: SsoConfig & { session: string },
	role: AwsRole,
	home = homedir(),
): Promise<string> {
	const file = configFile(home);
	const before = await readConfig(home);
	await mkdir(dirname(file), { recursive: true });
	await appendFile(
		file,
		`${before && !before.endsWith("\n") ? "\n" : ""}${before ? "\n" : ""}[sso-session ${sso.session}]
sso_start_url = ${sso.startUrl}
sso_region = ${sso.region}
sso_registration_scopes = sso:account:access

[profile ${sso.session}]
sso_session = ${sso.session}
sso_account_id = ${role.accountId}
sso_role_name = ${role.roleName}
`,
		{ mode: 0o600 },
	);
	return sso.session;
}

/** Production first: that is where a team keeps what everyone uses. */
export const prodFirst = <T>(all: T[], nameOf: (each: T) => string): T[] => {
	const isProd = (each: T) =>
		/(^|[^a-z])prod/i.test(nameOf(each)) &&
		!/(non|pre)[^a-z]?prod/i.test(nameOf(each));
	return [...all.filter(isProd), ...all.filter((each) => !isProd(each))];
};

let signedIn: {
	sso: SsoConfig & { session: string };
	token: string;
	roles: AwsRole[];
} | null = null;

/** The first role of this sign-in, production first, that can do what `can` asks. */
export async function roleThat(
	can: (credentials: AwsKeys) => Promise<boolean>,
	from = signedIn,
): Promise<AwsRole | null> {
	if (!from) return null;
	const { sso, token } = from;
	const roles = prodFirst(from.roles, (role) => role.accountName);
	const able = await Promise.all(
		roles.map(async ({ accountId, roleName }) => {
			try {
				const { roleCredentials } = await askPortal<{
					roleCredentials: AwsKeys;
				}>(sso, token, "federation/credentials", {
					account_id: accountId,
					role_name: roleName,
				});
				return await can(roleCredentials);
			} catch {
				return false;
			}
		}),
	);
	return roles.find((_, at) => able[at]) ?? null;
}

export const rolesToPick = (): AwsRole[] => signedIn?.roles ?? [];

/** The region an access portal is in: its page names the AWS services it calls. */
export async function portalRegion(startUrl: string): Promise<string> {
	const page = await fetch(startUrl, { signal: AbortSignal.timeout(15_000) })
		.then((res) => res.text())
		.catch(() => "");
	const region = page.match(/portal\.sso\.([a-z0-9-]+)\.amazonaws\.com/)?.[1];
	if (!region)
		throw new Error(
			`${startUrl} is not an AWS access portal, or it does not answer. Check the address.`,
		);
	return region;
}

export async function firstAwsSignIn(
	startUrl: string,
	openPage: (url: string) => void,
	home = homedir(),
): Promise<AwsRole[]> {
	const sso = {
		startUrl,
		region: await portalRegion(startUrl),
		session: freeName(await readConfig(home)),
		scopes: ["sso:account:access"],
	};
	await deviceSignIn(sso, openPage, { home });
	const { accessToken } = JSON.parse(
		await readFile(ssoCacheFile(sso, home), "utf8"),
	) as { accessToken: string };
	const roles = await listRoles(sso, accessToken);
	if (!roles.length)
		throw new Error(
			"You are signed in, but you have no AWS account there yet. Ask whoever manages AWS for access.",
		);
	signedIn = { sso, token: accessToken, roles };
	return roles;
}

export async function saveAwsRole(
	picked: Pick<AwsRole, "accountId" | "roleName">,
	home = homedir(),
): Promise<string> {
	const role = signedIn?.roles.find(
		({ accountId, roleName }) =>
			accountId === picked.accountId && roleName === picked.roleName,
	);
	if (!signedIn || !role) throw new Error("Sign in to AWS again.");
	const profile = await addProfile(signedIn.sso, role, home);
	signedIn = null;
	return profile;
}
