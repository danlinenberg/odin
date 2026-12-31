import { appendFile, mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { AwsKeys } from "main/lib/remote-host/ssm";
import { prodOnly } from "shared/host-setup";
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

export interface AwsSignIn {
	sso: SsoConfig & { session: string };
	token: string;
	roles: AwsRole[];
}

/**
 * The first role of this sign-in, in no test account and production first, that can do what `can`
 * asks. With none, `problem` is what AWS said about the first one it refused.
 */
export async function roleThat(
	{ sso, token, roles }: AwsSignIn,
	can: (credentials: AwsKeys) => Promise<boolean>,
): Promise<{ role: AwsRole } | { role: null; problem: string | null }> {
	const ordered = prodOnly(roles, (role) => role.accountName);
	let problem: string | null = null;
	const able = await Promise.all(
		ordered.map(async ({ accountId, accountName, roleName }) => {
			try {
				const { roleCredentials } = await askPortal<{
					roleCredentials: AwsKeys;
				}>(sso, token, "federation/credentials", {
					account_id: accountId,
					role_name: roleName,
				});
				// Only the keys: the expiry comes as a number, and the AWS SDK fails on it.
				const { accessKeyId, secretAccessKey, sessionToken } = roleCredentials;
				return await can({ accessKeyId, secretAccessKey, sessionToken });
			} catch (error) {
				const said = error instanceof Error ? error.message : String(error);
				console.warn(`[aws-connect] ${accountName} - ${roleName}: ${said}`);
				problem ??= said;
				return false;
			}
		}),
	);
	const role = ordered.find((_, at) => able[at]);
	return role ? { role } : { role: null, problem };
}

/** The token of a sign-in to this portal that is still good, so trying again asks for no approval. */
async function savedToken(
	sso: SsoConfig,
	home: string,
): Promise<string | null> {
	try {
		const saved = JSON.parse(await readFile(ssoCacheFile(sso, home), "utf8"));
		const isGood =
			saved.startUrl === sso.startUrl &&
			Date.parse(saved.expiresAt) > Date.now() + 5 * 60_000;
		return isGood ? saved.accessToken : null;
	} catch {
		return null;
	}
}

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

/** Signs in to the portal, and lists every account and role it gives. */
export async function firstAwsSignIn(
	startUrl: string,
	openPage: (url: string) => void,
	home = homedir(),
): Promise<AwsSignIn> {
	const sso = {
		startUrl,
		region: await portalRegion(startUrl),
		session: freeName(await readConfig(home)),
		scopes: ["sso:account:access"],
	};
	const saved = await savedToken(sso, home);
	if (saved) {
		const roles = await listRoles(sso, saved).catch(() => []);
		if (roles.length) return { sso, token: saved, roles };
	}

	await deviceSignIn(sso, openPage, { home });
	const token = await savedToken(sso, home);
	if (!token) throw new Error("AWS did not keep the sign-in. Try again.");
	const roles = await listRoles(sso, token);
	if (!roles.length)
		throw new Error(
			"You are signed in, but you have no AWS account there yet. Ask whoever manages AWS for access.",
		);
	return { sso, token, roles };
}
