import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ssoConfig } from "./aws-sso";
import { addProfile, freeName, listRoles } from "./aws-sso-setup";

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
