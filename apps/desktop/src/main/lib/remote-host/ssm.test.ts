import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	accessDenied,
	awsAnsweredHtml,
	cliCachedCredentials,
	dualStackUrl,
	keyInvalid,
	keyRefused,
	pluginArgs,
	pluginBuild,
	userMissing,
} from "./ssm";

describe("ssm", () => {
	test("a host that took none of the offered keys reads as a refused key", () => {
		expect(
			keyRefused(new Error("All configured authentication methods failed")),
		).toBe(true);
		expect(keyRefused(new Error("Timed out while waiting for handshake"))).toBe(
			false,
		);
	});

	test("Instance Connect calling a login key invalid reads as an invalid key", () => {
		expect(
			keyInvalid(
				new Error(
					"Invalid input parameter received for Invalid argument exception: ED25519 - SSH Public key is invalid",
				),
			),
		).toBe(true);
		expect(
			keyInvalid(
				Object.assign(new Error("bad"), { name: "InvalidArgsException" }),
			),
		).toBe(true);
		expect(keyInvalid(new Error("Timed out while waiting for handshake"))).toBe(
			false,
		);
	});

	test("a host without the login's Linux user reads as a missing user", () => {
		expect(
			userMissing(
				new Error(
					"The login key did not reach i-1 (Failed): id: 'odin-dan': no such user\ninstall: invalid user 'odin-dan'",
				),
			),
		).toBe(true);
		expect(
			userMissing(new Error("Timed out while waiting for handshake")),
		).toBe(false);
	});

	test("a call IAM refuses reads as access denied", () => {
		expect(
			accessDenied(
				new Error(
					"User: arn:aws:sts::1:assumed-role/Dev/a@b.com is not authorized to perform: ssm:SendCommand on resource: arn:aws:ec2:us-east-1:1:instance/i-1 with an explicit deny in an identity-based policy",
				),
			),
		).toBe(true);
		expect(
			accessDenied(
				Object.assign(new Error("denied"), { name: "AccessDeniedException" }),
			),
		).toBe(true);
		expect(
			accessDenied(new Error("All configured authentication methods failed")),
		).toBe(false);
	});

	test("an AWS error page parsed as JSON reads as AWS down", () => {
		expect(
			awsAnsweredHtml(
				new Error(
					`SyntaxError: Unexpected token '<', "<html>\n<h"... is not valid JSON`,
				),
			),
		).toBe(true);
		expect(awsAnsweredHtml(new Error("SSM session ended"))).toBe(false);
	});

	test("the plugin gets the session, region, profile and request the aws CLI gives it", () => {
		const request = {
			Target: "i-1",
			DocumentName: "AWS-StartSSHSession",
			Parameters: { portNumber: ["22"] },
		};
		expect(
			pluginArgs(
				{ SessionId: "s", TokenValue: "t", StreamUrl: "u" },
				request,
				"us-east-1",
				"dev",
			),
		).toEqual([
			'{"SessionId":"s","TokenValue":"t","StreamUrl":"u"}',
			"us-east-1",
			"StartSession",
			"dev",
			JSON.stringify(request),
			"https://ssm.us-east-1.api.aws",
		]);
	});

	test("the plugin's stream moves to AWS's dual-stack name, other URLs stay", () => {
		expect(
			dualStackUrl(
				"wss://ssmmessages.eu-west-1.amazonaws.com/v1/data-channel/s?role=publish_subscribe",
			),
		).toBe(
			"wss://ssmmessages.eu-west-1.api.aws/v1/data-channel/s?role=publish_subscribe",
		);
		expect(
			dualStackUrl("wss://ssmmessages.cn-north-1.amazonaws.com.cn/v1/x"),
		).toBe("wss://ssmmessages.cn-north-1.amazonaws.com.cn/v1/x");
		expect(dualStackUrl(undefined)).toBeUndefined();
	});

	test("a pinned build per supported platform, and a plain refusal elsewhere", () => {
		expect(pluginBuild("darwin", "arm64").sha256).toHaveLength(64);
		expect(pluginBuild("win32", "x64").binary.at(-1)).toBe(
			"session-manager-plugin.exe",
		);
		expect(() => pluginBuild("linux", "arm64")).toThrow(
			"not available on linux arm64",
		);
	});
});

describe("cliCachedCredentials", () => {
	const config =
		"[profile dev]\nsso_session = imagen\nsso_account_id = 919110890396\nsso_role_name = AdministratorAccess\n";
	// The file name the aws CLI wrote for this profile (botocore's sha1).
	const file = "02d1523726360fe50cce8237d59f13c5e2859eeb.json";
	const now = Date.parse("2026-11-15T12:00:00Z");

	test("reads the aws CLI's cached role keys until they run out", () => {
		const dir = mkdtempSync(join(tmpdir(), "cli-cache-"));
		const write = (expiration: string) =>
			writeFileSync(
				join(dir, file),
				JSON.stringify({
					ProviderType: "sso",
					Credentials: {
						AccessKeyId: "AKIA",
						SecretAccessKey: "s",
						SessionToken: "t",
						Expiration: expiration,
					},
				}),
			);
		write("2026-11-15T20:00:00Z");
		expect(cliCachedCredentials(config, "dev", dir, now)?.accessKeyId).toBe(
			"AKIA",
		);
		write("2026-11-15T12:00:30Z");
		expect(cliCachedCredentials(config, "dev", dir, now)).toBeUndefined();
		expect(cliCachedCredentials(config, "other", dir, now)).toBeUndefined();
		rmSync(dir, { recursive: true });
	});
});
