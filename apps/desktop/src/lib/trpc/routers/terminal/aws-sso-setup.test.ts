import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { AwsKeys } from "main/lib/remote-host/ssm";
import { ssoCacheFile, ssoConfig } from "./aws-sso";
import {
	addProfile,
	firstAwsSignIn,
	freeName,
	listRoles,
	portalRegion,
	roleThat,
} from "./aws-sso-setup";

const SSO = {
	startUrl: "https://acme.awsapps.com/start",
	region: "eu-west-1",
	session: "odin",
	scopes: ["sso:account:access"],
};
const ROLE = {
	accountId: "123456789012",
	accountName: "Acme Dev",
	roleName: "Developer",
};
const realFetch = globalThis.fetch;
const realConfig = process.env.AWS_CONFIG_FILE;
afterEach(() => {
	globalThis.fetch = realFetch;
	if (realConfig) process.env.AWS_CONFIG_FILE = realConfig;
});

test("the profile it writes is one the sign-in reads back", async () => {
	delete process.env.AWS_CONFIG_FILE;
	const home = mkdtempSync(join(tmpdir(), "odin-aws-"));
	expect(await addProfile(SSO, ROLE, home)).toBe("odin");
	const config = readFileSync(join(home, ".aws", "config"), "utf8");
	expect(ssoConfig(config, "odin")).toEqual(SSO);
	expect(config).toContain("sso_account_id = 123456789012");
	expect(config).toContain("sso_role_name = Developer");
});

test("what the config holds already stays, and its names are not taken", async () => {
	delete process.env.AWS_CONFIG_FILE;
	const home = mkdtempSync(join(tmpdir(), "odin-aws-"));
	const before = "[sso-session odin]\nsso_region = us-east-1";
	mkdirSync(join(home, ".aws"));
	writeFileSync(join(home, ".aws", "config"), before);
	expect(freeName(before)).toBe("odin-2");
	await addProfile({ ...SSO, session: "odin-2" }, ROLE, home);
	const config = readFileSync(join(home, ".aws", "config"), "utf8");
	expect(config.startsWith(`${before}\n\n[sso-session odin-2]`)).toBe(true);
	expect(ssoConfig(config, "odin-2")?.startUrl).toBe(SSO.startUrl);
});

test("listRoles reads every page of accounts, and each one's roles", async () => {
	const asked: string[] = [];
	globalThis.fetch = (async (input: URL, init: RequestInit) => {
		const url = new URL(input);
		asked.push(`${url.pathname}${url.search}`);
		expect(new Headers(init.headers).get("x-amz-sso_bearer_token")).toBe("t");
		if (url.pathname.endsWith("/roles"))
			return Response.json({
				roleList: [{ roleName: `R${url.searchParams.get("account_id")}` }],
			});
		return Response.json(
			url.searchParams.get("next_token")
				? { accountList: [{ accountId: "2" }], nextToken: null }
				: {
						accountList: [{ accountId: "1", accountName: "One" }],
						nextToken: "n",
					},
		);
	}) as unknown as typeof fetch;
	expect(await listRoles(SSO, "t")).toEqual([
		{ accountId: "1", accountName: "One", roleName: "R1" },
		{ accountId: "2", accountName: "2", roleName: "R2" },
	]);
	expect(asked).toHaveLength(4);
});

test("roleThat takes the first role that can, production first, and skips one AWS refuses", async () => {
	const role = (accountName: string, roleName: string) => ({
		accountId: accountName,
		accountName,
		roleName,
	});
	const from = {
		sso: SSO,
		token: "t",
		roles: [
			role("dev", "Developer"),
			role("acme", "Developer"),
			role("prod", "Refused"),
			role("prod", "ReadOnly"),
			role("prod", "Developer"),
		],
	};
	globalThis.fetch = (async (input: URL) => {
		const url = new URL(input);
		expect(url.pathname).toBe("/federation/credentials");
		const name = url.searchParams.get("role_name");
		if (name === "Refused") return new Response("", { status: 403 });
		return Response.json({
			roleCredentials: {
				accessKeyId: name,
				secretAccessKey: "s",
				sessionToken: "t",
				expiration: Date.now() + 3_600_000,
			},
		});
	}) as unknown as typeof fetch;
	// The AWS SDK fails on an expiry that is a number, so only the keys go on.
	const can = async (credentials: AwsKeys) => {
		expect(credentials).not.toHaveProperty("expiration");
		return credentials.accessKeyId === "Developer";
	};
	expect(await roleThat(from, can)).toEqual({
		role: role("prod", "Developer"),
	});
	expect(
		(await roleThat({ ...from, roles: [role("dev", "Developer")] }, can)).role,
	).toBeNull();
	expect(await roleThat(from, async () => false)).toEqual({
		role: null,
		problem: "AWS answered 403 for federation/credentials",
	});
});

test("trying again uses the sign-in that is still good, with no page to approve", async () => {
	delete process.env.AWS_CONFIG_FILE;
	const home = mkdtempSync(join(tmpdir(), "odin-aws-"));
	const file = ssoCacheFile(SSO, home);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(
		file,
		JSON.stringify({
			startUrl: SSO.startUrl,
			accessToken: "kept",
			expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
		}),
	);
	globalThis.fetch = (async (input: string | URL) => {
		const url = String(input);
		if (url === SSO.startUrl)
			return new Response("https://portal.sso.eu-west-1.amazonaws.com");
		if (url.includes("assignment/accounts"))
			return Response.json({
				accountList: [{ accountId: "123456789012", accountName: "Acme" }],
			});
		if (url.includes("assignment/roles"))
			return Response.json({ roleList: [{ roleName: "Developer" }] });
		throw new Error(`unexpected call: ${url}`);
	}) as unknown as typeof fetch;
	const { token, roles } = await firstAwsSignIn(
		SSO.startUrl,
		() => {
			throw new Error("asked to approve again");
		},
		home,
	);
	expect(token).toBe("kept");
	expect(roles.map((role) => role.roleName)).toEqual(["Developer"]);
});

test("portalRegion reads the region off the portal's page, and says when it is none", async () => {
	const answer = (page: string) => {
		globalThis.fetch = (async () =>
			new Response(page)) as unknown as typeof fetch;
	};
	answer("connect-src https://portal.sso.eu-west-1.amazonaws.com 'self'");
	expect(await portalRegion(SSO.startUrl)).toBe("eu-west-1");
	answer("<html>Not found</html>");
	await expect(portalRegion(SSO.startUrl)).rejects.toThrow("Check the address");
});
