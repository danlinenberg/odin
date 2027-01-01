import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import {
	HOST_MEMORY_WATCH_SH,
	HOST_PRUNE_ALL_SH,
	HOST_SERVICE_PY,
	hostGithubLoginFile,
	hostPorts,
	hostServiceInstallScript,
	lingerCurrent,
	lingerScript,
} from "./host-service";

// The real service, on spare ports, with a token file of its own.
const PORT = 40_000 + Math.floor(Math.random() * 10_000);
const dir = mkdtempSync(join(tmpdir(), "odin-host-service-"));
let proc: ReturnType<typeof Bun.spawn> | undefined;
const url = `http://127.0.0.1:${PORT}`;
const post = (
	form: Record<string, string>,
	headers: Record<string, string> = {},
) =>
	fetch(`${url}/odin`, {
		method: "POST",
		headers,
		body: new URLSearchParams(form),
	});

// A GitHub token endpoint of our own: each refresh rotates the pair.
const refreshes: string[] = [];
const repoChecks: string[] = [];
let issued = 0;
const github = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	fetch: async (req) => {
		const path = new URL(req.url).pathname;
		// GitHub's /repos/acme/private: shown to the other account's token alone.
		if (path.startsWith("/repos/")) {
			repoChecks.push(path);
			return new Response("", {
				status:
					path === "/repos/acme/private" &&
					req.headers.get("authorization") === "Bearer gho_copy"
						? 200
						: 404,
			});
		}
		// GitHub's /user: 401 for a token it revoked.
		if (path === "/user")
			return new Response("", {
				status: req.headers.get("authorization")?.includes("revoked")
					? 401
					: 200,
			});
		refreshes.push(await req.text());
		issued += 1;
		return Response.json({
			access_token: `gho_new${issued}`,
			refresh_token: `ghr_${issued + 1}`,
			expires_in: 28_800,
		});
	},
});
// Slack's Web API, for /read while the laptop sleeps: a two-message thread,
// and conversations.replies refused like Slack refuses it once a minute.
let repliesLimited = false;
const slackApi = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	fetch: (req) => {
		const method = new URL(req.url).pathname.split("/").pop();
		if (req.headers.get("authorization") !== "Bearer xoxp-test")
			return Response.json({ ok: false, error: "invalid_auth" });
		if (method === "auth.test")
			return Response.json({ ok: true, user_id: "UME" });
		if (method === "users.info")
			return Response.json({
				ok: true,
				user: { profile: { real_name: "Asker" } },
			});
		const ask = {
			ts: "1794210762.039649",
			user: "UASK",
			text: "can i get <@UME> creds",
		};
		if (method === "conversations.replies")
			return repliesLimited
				? new Response("", { status: 429, headers: { "retry-after": "60" } })
				: Response.json({
						ok: true,
						messages: [
							ask,
							{ ts: "1794210800.000000", user: "UME", text: "on it" },
						],
					});
		if (method === "reactions.get")
			return Response.json({ ok: true, message: ask });
		return Response.json({ ok: false, error: "unknown_method" });
	},
});
// Atlassian: the token endpoint rotates the pair; the API answers who the token is.
const jiraRefreshes: { refresh_token?: string; client_secret?: string }[] = [];
// Notion: the token endpoint rotates the pair; the API refuses the old token with a 401.
const notionRefreshes: { body: { refresh_token?: string }; auth: string }[] =
	[];
const notion = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/v1/oauth/token") {
			notionRefreshes.push({
				body: await req.json(),
				auth: req.headers.get("authorization") ?? "",
			});
			return Response.json({
				access_token: `notion_new${notionRefreshes.length}`,
				refresh_token: `notion_r${notionRefreshes.length + 1}`,
			});
		}
		const auth = req.headers.get("authorization");
		if (auth === "Bearer notion_old")
			return new Response("expired", { status: 401 });
		return new Response(`${path} ${auth}`);
	},
});
const jira = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/oauth/token") {
			jiraRefreshes.push(await req.json());
			return Response.json({
				access_token: `jira_new${jiraRefreshes.length}`,
				refresh_token: `jira_r${jiraRefreshes.length + 1}`,
				expires_in: 3600,
			});
		}
		return new Response(`${path} ${req.headers.get("authorization")}`);
	},
});
const pairFile = (login: string) =>
	join(dir, "github", hostGithubLoginFile(login));
const token = (query: string, rejected?: string) =>
	fetch(`${url}/token?${query}`, {
		method: rejected ? "POST" : "GET",
		body: rejected,
	});

beforeAll(async () => {
	if (!live) return;
	writeFileSync(
		join(dir, "tokens.json"),
		JSON.stringify({
			slack: "xoxp-test",
			githubLogin: "dan-work",
			githubAccounts: { other: "gho_copy" },
		}),
	);
	mkdirSync(join(dir, "github"));
	writeFileSync(join(dir, "svc.py"), HOST_SERVICE_PY);
	proc = Bun.spawn(
		[
			"python3",
			join(dir, "svc.py"),
			userInfo().username,
			join(dir, "tokens.json"),
			String(PORT),
		],
		{
			stderr: "pipe",
			env: {
				PATH: process.env.PATH,
				ODIN_GITHUB_TOKEN_URL: `http://127.0.0.1:${github.port}/token`,
				ODIN_GITHUB_USER_URL: `http://127.0.0.1:${github.port}/user`,
				ODIN_GITHUB_REPOS_URL: `http://127.0.0.1:${github.port}/repos/`,
				ODIN_SLACK_API: `http://127.0.0.1:${slackApi.port}/api/`,
				ODIN_JIRA_TOKEN_URL: `http://127.0.0.1:${jira.port}/oauth/token`,
				ODIN_JIRA_API: `http://127.0.0.1:${jira.port}/ex/jira/`,
				ODIN_NOTION_TOKEN_URL: `http://127.0.0.1:${notion.port}/v1/oauth/token`,
				ODIN_NOTION_API: `http://127.0.0.1:${notion.port}/v1/`,
				ODIN_TUNNEL_TIMEOUT: "1",
				ODIN_TEAM_DIR: join(dir, "team"),
			},
		},
	);
	for (let i = 0; i < 30; i++) {
		if (
			await fetch(`${url}/health`, { signal: AbortSignal.timeout(500) }).then(
				(r) => r.ok,
				() => false,
			)
		)
			return;
		await Bun.sleep(100);
	}
	proc.kill();
	const why = await new Response(proc.stderr as ReadableStream).text();
	throw new Error(`Odin's host service didn't start: ${why.slice(-500)}`);
}, 20_000);
afterAll(() => {
	proc?.kill();
	github.stop(true);
	jira.stop(true);
	notion.stop(true);
});

// The service is for Linux hosts. CI's macOS runners start python3 but never
// let it answer on a local port, so the live checks run everywhere else.
const live = !(process.env.CI && process.platform === "darwin");

describe.skipIf(!live)("Odin's host service", () => {
	test("refuses browsers, and keeps calls inside the service's API", async () => {
		expect(
			(await post({ action: "service" }, { Origin: "https://x.example" }))
				.status,
		).toBe(403);
		expect(
			await (
				await post({
					action: "service",
					service: "slack",
					path: "https://x.example/a",
				})
			).text(),
		).toStartWith(
			`path must be relative to http://127.0.0.1:${slackApi.port}/api/`,
		);
	});

	test("says which connectors aren't on the host, and when the laptop is asleep", async () => {
		expect(
			await (
				await post({ action: "service", service: "notion", path: "users/me" })
			).text(),
		).toStartWith("notion isn't on this host.");
		const asleep = await post({ action: "sessions" });
		expect(asleep.status).toBe(503);
	});

	test("reads a Slack thread on the host while the laptop sleeps, or the linked message when Slack holds replies back", async () => {
		const read = () =>
			fetch(
				`${url}/read?url=${encodeURIComponent("https://x.slack.com/archives/D08EZA9PSKU/p1794210762039649")}`,
			);
		const res = await read();
		expect(res.status).toBe(200);
		const text = await res.text();
		expect(text).toContain("Asker [LINKED]: can i get @ME creds");
		expect(text).toContain("ME: on it");
		repliesLimited = true;
		try {
			const one = await (await read()).text();
			expect(one).toStartWith(
				"(Only the linked message: Slack is rate-limiting",
			);
			expect(one).not.toContain("on it");
		} finally {
			repliesLimited = false;
		}
	});

	test("a copy older than a push is replaced by the laptop's current tokens, fetched with the secret", async () => {
		const tokensFile = join(dir, "tokens.json");
		const before = readFileSync(tokensFile, "utf8");
		writeFileSync(
			tokensFile,
			JSON.stringify({
				githubLogin: "sleeper",
				github: "gho_stale",
				tunnel: "s3cret",
			}),
		);
		// Last written an hour ago: the laptop slept through its sends.
		const hourAgo = new Date(Date.now() - 3600_000);
		utimesSync(tokensFile, hourAgo, hourAgo);
		const seen: (string | null)[] = [];
		const laptop = Bun.serve({
			port: PORT + 1,
			hostname: "127.0.0.1",
			fetch: (req) => {
				seen.push(req.headers.get("x-odin-tunnel"));
				return Response.json({
					githubLogin: "sleeper",
					github: "gho_fresh",
					tunnel: "s3cret",
				});
			},
		});
		try {
			const res = await token("service=github&login=sleeper");
			expect(await res.text()).toBe("gho_fresh");
			expect(seen).toEqual(["s3cret"]);
			expect(JSON.parse(readFileSync(tokensFile, "utf8")).github).toBe(
				"gho_fresh",
			);
		} finally {
			laptop.stop(true);
			writeFileSync(tokensFile, before);
		}
	});

	test("a copy GitHub revoked is replaced by the laptop's current one at once, not after the half hour", async () => {
		const tokensFile = join(dir, "tokens.json");
		const before = readFileSync(tokensFile, "utf8");
		writeFileSync(
			tokensFile,
			JSON.stringify({
				githubLogin: "fresh",
				github: "gho_revoked",
				tunnel: "s3cret",
			}),
		);
		const laptop = Bun.serve({
			port: PORT + 1,
			hostname: "127.0.0.1",
			fetch: () =>
				Response.json({
					githubLogin: "fresh",
					github: "gho_from_gh",
					tunnel: "s3cret",
				}),
		});
		try {
			const res = await token("service=github&login=fresh");
			expect(await res.text()).toBe("gho_from_gh");
		} finally {
			laptop.stop(true);
			writeFileSync(tokensFile, before);
		}
	});

	test("passes requests on to the laptop with the user's tunnel secret", async () => {
		const tokensFile = join(dir, "tokens.json");
		const before = readFileSync(tokensFile, "utf8");
		writeFileSync(
			tokensFile,
			JSON.stringify({ ...JSON.parse(before), tunnel: "s3cret" }),
		);
		const seen: (string | null)[] = [];
		// The laptop's end of the tunnel, on the port the service passes to.
		const laptop = Bun.serve({
			port: PORT + 1,
			hostname: "127.0.0.1",
			fetch: (req) => {
				seen.push(req.headers.get("x-odin-tunnel"));
				return new Response("board");
			},
		});
		try {
			const res = await post({ action: "sessions" });
			expect(await res.text()).toBe("board");
			expect(seen).toEqual(["s3cret"]);
		} finally {
			laptop.stop(true);
			writeFileSync(tokensFile, before);
		}
	});

	test("a slow call on a laptop that is up says so, not that the laptop is asleep", async () => {
		// The laptop's end of the tunnel: its health check answers, the call itself runs past the limit.
		const laptop = Bun.serve({
			port: PORT + 1,
			hostname: "127.0.0.1",
			fetch: async (req) => {
				if (new URL(req.url).pathname === "/health") return new Response("ok");
				await Bun.sleep(2_000);
				return new Response("too late");
			},
		});
		try {
			const res = await post({ action: "sessions" });
			expect(res.status).toBe(504);
			expect(await res.text()).toContain("Odin on the laptop is up");
		} finally {
			laptop.stop(true);
		}
	});

	test("a session's GitHub token: the host's own sign-in while it has time left", async () => {
		writeFileSync(
			pairFile("dan-work"),
			JSON.stringify({
				access_token: "gho_live",
				refresh_token: "ghr_1",
				expires_at: Date.now() / 1000 + 3600,
				client_id: "Ov23host",
			}),
		);
		const res = await token("service=github&login=dan-work");
		expect(res.status).toBe(200);
		expect(await res.text()).toBe("gho_live");
		expect(refreshes).toHaveLength(0);
		// No login named: the default account's.
		expect(await (await token("service=github")).text()).toBe("gho_live");
	});

	test("near expiry it is refreshed first, and the rotated pair is what the host keeps", async () => {
		writeFileSync(
			pairFile("dan-work"),
			JSON.stringify({
				access_token: "gho_old",
				refresh_token: "ghr_1",
				expires_at: Date.now() / 1000 + 20 * 60,
				client_id: "Ov23host",
			}),
		);
		expect(await (await token("service=github&login=dan-work")).text()).toBe(
			"gho_new1",
		);
		expect(refreshes).toEqual([
			"client_id=Ov23host&grant_type=refresh_token&refresh_token=ghr_1",
		]);
		const kept = JSON.parse(readFileSync(pairFile("dan-work"), "utf8"));
		expect(kept.access_token).toBe("gho_new1");
		expect(kept.refresh_token).toBe("ghr_2");
		expect(kept.client_id).toBe("Ov23host");
		expect(kept.expires_at).toBeGreaterThan(Date.now() / 1000 + 28_000);
		// Fresh now: no second exchange.
		expect(await (await token("service=github&login=dan-work")).text()).toBe(
			"gho_new1",
		);
		expect(refreshes).toHaveLength(1);
	});

	test("GitHub refusing the token refreshes it once, not on every retry", async () => {
		expect(
			await (await token("service=github&login=dan-work", "gho_new1")).text(),
		).toBe("gho_new2");
		expect(refreshes).toHaveLength(2);
		expect(refreshes[1]).toContain("refresh_token=ghr_2");
		expect(
			await (await token("service=github&login=dan-work", "gho_new1")).text(),
		).toBe("gho_new2");
		expect(refreshes).toHaveLength(2);
	});

	test("an account with no sign-in of its own gets the laptop's copy, and a repo owner picks the account", async () => {
		expect(await (await token("service=github&login=other")).text()).toBe(
			"gho_copy",
		);
		expect(
			await (await token("service=github&login=dan-work&owner=Other")).text(),
		).toBe("gho_copy");
		// An owner the host has no account for: the session's own.
		expect(
			await (await token("service=github&login=dan-work&owner=acme")).text(),
		).toBe("gho_new2");
		// An account the host doesn't have: the default one's, as a launch picks.
		expect(await (await token("service=github&login=nobody")).text()).toBe(
			"gho_new2",
		);
	});

	test("an org's repo gets the account GitHub shows it to, not the session's, and the answer is remembered", async () => {
		// The session pins dan-work, but only the other account is in the org that owns the repo.
		const ask = "service=github&login=dan-work&owner=acme&repo=private";
		expect(await (await token(ask)).text()).toBe("gho_copy");
		expect(repoChecks).toEqual(["/repos/acme/private", "/repos/acme/private"]);
		expect(await (await token(ask)).text()).toBe("gho_copy");
		expect(repoChecks).toHaveLength(2);
		// A repo no account sees: the session's own, as before.
		expect(
			await (
				await token("service=github&login=dan-work&owner=acme&repo=gone")
			).text(),
		).toBe("gho_new2");
		// An owner the host holds an account for is never asked about.
		expect(
			await (
				await token("service=github&login=dan-work&owner=other&repo=x")
			).text(),
		).toBe("gho_copy");
		expect(repoChecks).toHaveLength(4);
		expect((await token("service=github&owner=acme&repo=a/b")).status).toBe(
			400,
		);
	});

	test("the token endpoint takes GitHub logins only, for GitHub only", async () => {
		expect((await token("service=github&login=../tokens")).status).toBe(400);
		expect((await token("service=slack")).status).toBe(404);
		expect(
			(await fetch(`${url}/token?service=github`, { headers: { Origin: "x" } }))
				.status,
		).toBe(403);
	});

	test("no token for the account at all says where to turn it on", async () => {
		rmSync(pairFile("dan-work"));
		writeFileSync(join(dir, "tokens.json"), JSON.stringify({ slack: "x" }));
		const res = await token("service=github&login=dan-work");
		expect(res.status).toBe(404);
		expect(await res.text()).toContain("GitHub accounts on the host");
	});

	test("Agent to agent: the user's Odin posts its team link and gets the other host users' links", async () => {
		const team = (link: unknown) =>
			fetch(`${url}/team`, { method: "POST", body: JSON.stringify({ link }) });
		const other = "odin-team:eyJrIjoib3RoZXIifQ";
		mkdirSync(join(dir, "team"), { recursive: true });
		writeFileSync(
			join(dir, "team", "alex.json"),
			JSON.stringify({ link: other }),
		);
		const res = await team("odin-team:bWluZQ");
		expect(res.status).toBe(200);
		// Mine isn't in the answer, only theirs.
		expect(await res.json()).toEqual([other]);
		const mine = join(dir, "team", `${userInfo().username}.json`);
		expect(JSON.parse(readFileSync(mine, "utf8"))).toEqual({
			link: "odin-team:bWluZQ",
		});
		expect((await team("https://example.com")).status).toBe(400);
		// Turned off: mine goes, theirs is still listed.
		expect(await (await team(null)).json()).toEqual([other]);
		expect(existsSync(mine)).toBe(false);
	});

	test("the user's own Odin sends its tokens and sign-ins to the service, which writes them 0600 and drops accounts turned off", async () => {
		const send = (path: string, body: unknown) =>
			fetch(`${url}${path}`, { method: "POST", body: JSON.stringify(body) });
		const pair = { access_token: "gho_pair", refresh_token: "ghr_x" };
		expect((await send("/github-pair?login=Dan-Work", pair)).status).toBe(200);
		expect((await send("/github-pair?login=other", pair)).status).toBe(200);
		expect(JSON.parse(readFileSync(pairFile("dan-work"), "utf8"))).toEqual(
			pair,
		);
		expect(statSync(pairFile("dan-work")).mode & 0o777).toBe(0o600);
		const res = await send("/tokens", {
			tokens: { slack: "xoxp-new", githubLogin: "dan-work" },
			githubKeep: ["Dan-Work"],
		});
		expect(res.status).toBe(200);
		const tokensFile = join(dir, "tokens.json");
		expect(JSON.parse(readFileSync(tokensFile, "utf8"))).toEqual({
			slack: "xoxp-new",
			githubLogin: "dan-work",
		});
		expect(statSync(tokensFile).mode & 0o777).toBe(0o600);
		// The account no longer kept loses the host's own sign-in.
		expect(existsSync(pairFile("other"))).toBe(false);
		expect(existsSync(pairFile("dan-work"))).toBe(true);
		// Nonsense is refused, and the file stays as it was.
		expect((await send("/tokens", { slack: "x" })).status).toBe(400);
		expect((await send("/github-pair?login=a'b", pair)).status).toBe(400);
		expect((await send("/github-pair?login=x", { nope: 1 })).status).toBe(400);
		expect(JSON.parse(readFileSync(tokensFile, "utf8")).slack).toBe("xoxp-new");
	});

	test("the host's own Jira sign-in answers Jira calls, refreshes itself before it expires, and goes with the connector", async () => {
		const send = (path: string, body: unknown) =>
			fetch(`${url}${path}`, { method: "POST", body: JSON.stringify(body) });
		const jiraFile = join(dir, "jira.json");
		const tokens = {
			tokens: { jira: "laptop_copy", jiraBase: "https://laptop.example/" },
		};
		expect((await send("/tokens", { ...tokens, jiraKeep: true })).status).toBe(
			200,
		);
		expect((await send("/jira-pair", { access_token: "x" })).status).toBe(400);
		const pair = {
			access_token: "jira_old",
			refresh_token: "jira_r1",
			expires_at: Date.now() / 1000 + 30,
			client_id: "cid",
			client_secret: "secret",
			cloud_id: "cloud1",
		};
		expect((await send("/jira-pair", pair)).status).toBe(200);
		expect(statSync(jiraFile).mode & 0o777).toBe(0o600);
		// 30 seconds left: refreshed with the app's secret, the rotated pair kept.
		const res = await post({
			action: "service",
			service: "jira",
			path: "rest/api/3/myself",
		});
		expect(await res.text()).toContain(
			"/ex/jira/cloud1/rest/api/3/myself Bearer jira_new1",
		);
		expect(jiraRefreshes.at(-1)).toMatchObject({
			refresh_token: "jira_r1",
			client_secret: "secret",
		});
		expect(JSON.parse(readFileSync(jiraFile, "utf8")).refresh_token).toBe(
			"jira_r2",
		);
		// Fresh now: no second refresh.
		await post({ action: "service", service: "jira", path: "x" });
		expect(jiraRefreshes.length).toBe(1);
		// Jira off on the host: the sign-in goes.
		expect((await send("/tokens", tokens)).status).toBe(200);
		expect(existsSync(jiraFile)).toBe(false);
	});

	test("the host's own Notion sign-in answers Notion calls, refreshes itself when Notion refuses it, and goes with the connector", async () => {
		const send = (path: string, body: unknown) =>
			fetch(`${url}${path}`, { method: "POST", body: JSON.stringify(body) });
		const notionFile = join(dir, "notion.json");
		const tokens = { tokens: { notion: "laptop_copy" } };
		expect(
			(await send("/tokens", { ...tokens, notionKeep: true })).status,
		).toBe(200);
		expect((await send("/notion-pair", { access_token: "x" })).status).toBe(
			400,
		);
		const pair = {
			access_token: "notion_old",
			refresh_token: "notion_r1",
			client_id: "cid",
			client_secret: "secret",
		};
		expect((await send("/notion-pair", pair)).status).toBe(200);
		expect(statSync(notionFile).mode & 0o777).toBe(0o600);
		// Refused: refreshed with the app's Basic auth, the call goes again, the rotated pair kept.
		const res = await post({
			action: "service",
			service: "notion",
			path: "users/me",
		});
		expect(await res.text()).toContain("/v1/users/me Bearer notion_new1");
		expect(notionRefreshes.at(-1)).toMatchObject({
			body: { refresh_token: "notion_r1" },
			auth: `Basic ${Buffer.from("cid:secret").toString("base64")}`,
		});
		expect(JSON.parse(readFileSync(notionFile, "utf8")).refresh_token).toBe(
			"notion_r2",
		);
		// Notion off on the host: the sign-in goes, and the laptop's token is gone with it.
		expect((await send("/tokens", { tokens: {} })).status).toBe(200);
		expect(existsSync(notionFile)).toBe(false);
	});
});

test("setup gives each host user a service of their own, run by odin, which alone can read the tokens", () => {
	const script = hostServiceInstallScript("odin-dan");
	expect(script).toContain("'User=odin'");
	expect(script).toContain(
		"install -d -m 700 -o odin -g odin /var/lib/odin /var/lib/odin/odin-dan /var/lib/odin/odin-dan/github",
	);
	expect(script).toContain(
		"host-service.py odin-dan /var/lib/odin/odin-dan/tokens.json $((40000 + $(id -u odin-dan) % 10000 * 2))",
	);
	expect(script).toContain("/etc/systemd/system/odin-host-odin-dan.service");
	// A new script reaches every user's service, not only the one installing it.
	expect(script).toContain(
		"systemctl restart odin-host-odin-dan 'odin-host-*.service'",
	);
	expect(() => hostServiceInstallScript("x; rm -rf /")).toThrow();
});

test("setup keeps the host user's systemd up between logins, so a dropped connection ends no session", () => {
	const script = hostServiceInstallScript("odin-dan");
	expect(script).toContain(`  ${lingerScript("odin-dan")}\nfi`);
	const dir = mkdtempSync(join(tmpdir(), "odin-linger-"));
	try {
		// A stand-in loginctl that records what it was asked.
		writeFileSync(
			join(dir, "loginctl"),
			`#!/bin/sh\necho "$@" > "${dir}/asked"\n`,
			{ mode: 0o755 },
		);
		execFileSync("/bin/bash", ["-c", lingerScript("odin-dan")], {
			env: { PATH: `${dir}:/usr/bin:/bin` },
		});
		expect(readFileSync(join(dir, "asked"), "utf8")).toBe(
			"enable-linger odin-dan\n",
		);
		// Not lingering yet: the service is out of date, and the next update turns it on.
		const lingers = (path: string) =>
			spawnSync("/bin/bash", ["-c", lingerCurrent("odin-nobody-here")], {
				env: { PATH: path },
			}).status === 0;
		expect(lingers(`${dir}:/usr/bin:/bin`)).toBe(false);
		// A host without logind has nothing to keep up.
		const bare = mkdtempSync(join(tmpdir(), "odin-nologind-"));
		symlinkSync("/bin/bash", join(bare, "bash"));
		expect(lingers(bare)).toBe(true);
		rmSync(bare, { recursive: true, force: true });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("setup runs every host user's worktree prune hourly, as that user", () => {
	const script = hostServiceInstallScript("odin-dan");
	expect(script).toContain(
		`printf %s '${Buffer.from(HOST_PRUNE_ALL_SH).toString("base64")}' | base64 -d > /usr/local/lib/odin/prune-all.sh`,
	);
	expect(script).toContain("'OnUnitActiveSec=1h'");
	expect(script).toContain("systemctl enable --now odin-prune.timer");
});

// stat -c, flock and timeout: Linux, as on a host.
test.skipIf(process.platform !== "linux")(
	"the hourly prune runs each user's own pass, and skips one with none",
	() => {
		const dir = mkdtempSync(join(tmpdir(), "odin-prune-all-"));
		try {
			const home = join(dir, "alex");
			mkdirSync(join(home, ".odin"), { recursive: true });
			writeFileSync(
				join(home, ".odin", "prune-pass.sh"),
				'echo "$HOME" > "$HOME/ran"\n',
			);
			mkdirSync(join(dir, "riley"));
			const me = execFileSync("id", ["-un"], { encoding: "utf8" }).trim();
			execFileSync("bash", ["-c", HOST_PRUNE_ALL_SH], {
				env: {
					PATH: "/usr/bin:/bin",
					ODIN_USERS: `${me} ${home}\n${me} ${join(dir, "riley")}`,
				},
			});
			expect(readFileSync(join(home, "ran"), "utf8")).toBe(`${home}\n`);
			expect(existsSync(join(dir, "riley", "ran"))).toBe(false);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	},
);

/** Up to 10s for the watch to act: a busy CI machine is slow to start bash. */
const waitUntil = (isDone: () => boolean) => {
	for (let tries = 0; tries < 100 && !isDone(); tries++) Bun.sleepSync(100);
};

test("setup runs the host's memory watch, which leaves processes alone while all sessions have room", () => {
	const script = hostServiceInstallScript("odin-dan");
	expect(script).toContain(
		`printf %s '${Buffer.from(HOST_MEMORY_WATCH_SH).toString("base64")}' | base64 -d > /usr/local/lib/odin/memory-watch-v2.sh`,
	);
	// An older Odin rewrites memory-watch.sh and the unit: neither may be what runs.
	expect(script).not.toContain("/memory-watch.sh");
	expect(script).toContain(
		"'ExecStart=' 'ExecStart=/bin/bash /usr/local/lib/odin/memory-watch-v2.sh' > /etc/systemd/system/odin-memory-watch.service.d/odin-v2.conf",
	);
	expect(script).toContain("systemctl restart odin-memory-watch");
	const dir = mkdtempSync(join(tmpdir(), "odin-watch-"));
	try {
		writeFileSync(
			join(dir, "memory.pressure"),
			"some avg10=20.00 avg60=1 avg300=1 total=1\nfull avg10=12.00 avg60=1 avg300=1 total=1\n",
		);
		// A stand-in process lister that only records that it ran.
		const lister = join(dir, ["p", "s"].join(""));
		writeFileSync(lister, '#!/bin/sh\ntouch "$0.ran"\n', { mode: 0o755 });
		writeFileSync(
			join(dir, "watch.sh"),
			HOST_MEMORY_WATCH_SH.replace("sleep 5", "sleep 0.2"),
		);
		const run = Bun.spawn(["bash", join(dir, "watch.sh")], {
			env: { PATH: `${dir}:/usr/bin:/bin`, ODIN_CGROUP: dir, ODIN_PROC: dir },
		});
		Bun.sleepSync(800);
		run.kill();
		// Under 40% it never even lists the processes.
		expect(existsSync(`${lister}.ran`)).toBe(false);
		writeFileSync(
			join(dir, "memory.pressure"),
			"some avg10=99.00 avg60=1 avg300=1 total=1\nfull avg10=95.00 avg60=1 avg300=1 total=1\n",
		);
		const busy = Bun.spawn(["bash", join(dir, "watch.sh")], {
			env: { PATH: `${dir}:/usr/bin:/bin`, ODIN_CGROUP: dir, ODIN_PROC: dir },
		});
		waitUntil(() => existsSync(`${lister}.ran`));
		busy.kill();
		// At 40% or more it looks for the biggest process to stop.
		expect(existsSync(`${lister}.ran`)).toBe(true);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("the memory watch makes running sessions killable, and leaves sshd, tmux and system services shielded", () => {
	const root = mkdtempSync(join(tmpdir(), "odin-oom-"));
	const user = "0::/user.slice/user-1001.slice/session.scope\n";
	const processes = [
		["10", "claude", user, "-1000", "0"],
		["11", "tmux: server", user, "-1000", "-1000"],
		["12", "sshd-session", user, "-1000", "-1000"],
		[
			"13",
			"amazon-ssm-agen",
			"0::/system.slice/ssm.service\n",
			"-1000",
			"-1000",
		],
		["14", "chrome", user, "300", "300"],
	];
	try {
		for (const [pid, comm, cgroup, score] of processes) {
			mkdirSync(join(root, pid));
			writeFileSync(join(root, pid, "comm"), `${comm}\n`);
			writeFileSync(join(root, pid, "cgroup"), cgroup);
			writeFileSync(join(root, pid, "oom_score_adj"), `${score}\n`);
		}
		writeFileSync(
			join(root, "watch.sh"),
			HOST_MEMORY_WATCH_SH.replace("sleep 5", "sleep 0.2"),
		);
		const run = Bun.spawn(["bash", join(root, "watch.sh")], {
			env: { PATH: "/usr/bin:/bin", ODIN_CGROUP: root, ODIN_PROC: root },
		});
		Bun.sleepSync(800);
		// A session an older Odin starts while the watch already runs.
		mkdirSync(join(root, "15"));
		writeFileSync(join(root, "15", "comm"), "python\n");
		writeFileSync(join(root, "15", "cgroup"), user);
		writeFileSync(join(root, "15", "oom_score_adj"), "-1000\n");
		waitUntil(
			() =>
				readFileSync(join(root, "15", "oom_score_adj"), "utf8").trim() === "0",
		);
		run.kill();
		expect(readFileSync(join(root, "15", "oom_score_adj"), "utf8").trim()).toBe(
			"0",
		);
		for (const [pid, , , , after] of processes)
			expect(
				readFileSync(join(root, pid, "oom_score_adj"), "utf8").trim(),
			).toBe(after);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("each uid has its own pair of ports", () => {
	expect(hostPorts(1000)).toEqual({ service: 42000, tunnel: 42001 });
	expect(hostPorts(1001).service).toBe(42002);
});
