import { appendFile, mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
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

async function portal<T>(
	sso: SsoConfig,
	token: string,
	path: string,
	key: string,
): Promise<T[]> {
	const found: T[] = [];
	let next: string | undefined;
	do {
		const url = new URL(
			`https://portal.sso.${sso.region}.amazonaws.com/assignment/${path}`,
		);
		url.searchParams.set("max_result", "100");
		if (next) url.searchParams.set("next_token", next);
		const res = await fetch(url, {
			headers: { "x-amz-sso_bearer_token": token },
		});
		if (!res.ok) throw new Error(`AWS did not list your ${key}: ${res.status}`);
		const page = (await res.json()) as Record<string, T[] | undefined> & {
			nextToken?: string | null;
		};
		found.push(...(page[key] ?? []));
		next = page.nextToken ?? undefined;
	} while (next);
	return found;
}

export async function listRoles(
	sso: SsoConfig,
	token: string,
): Promise<AwsRole[]> {
	const accounts = await portal<{ accountId: string; accountName?: string }>(
		sso,
		token,
		"accounts",
		"accountList",
	);
	const roles: AwsRole[] = [];
	// One account at a time: the portal throttles a burst.
	for (const { accountId, accountName } of accounts)
		for (const { roleName } of await portal<{ roleName: string }>(
			sso,
			token,
			`roles?account_id=${encodeURIComponent(accountId)}`,
			"roleList",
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

let signedIn: {
	sso: SsoConfig & { session: string };
	roles: AwsRole[];
} | null = null;

export const rolesToPick = (): AwsRole[] => signedIn?.roles ?? [];

export async function firstAwsSignIn(
	{ startUrl, region }: { startUrl: string; region: string },
	openPage: (url: string) => void,
	home = homedir(),
): Promise<AwsRole[]> {
	const sso = {
		startUrl,
		region,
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
	signedIn = { sso, roles };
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
