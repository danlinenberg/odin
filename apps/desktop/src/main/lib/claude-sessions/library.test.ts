import { describe, expect, it } from "bun:test";
import {
	artifactTitlesReader,
	libraryLinksIn,
	viewedLibraryLinks,
	viewedLinksReader,
} from "./library";

const session = { sessionId: "s1", project: "-Users-me-dev-app", updatedAt: 1 };

describe("libraryLinksIn", () => {
	it("keeps artifacts Claude published, named by their line", () => {
		const links = libraryLinksIn(
			[
				{
					role: "user",
					text: "see https://claude.ai/artifact/pasted-by-me",
					at: "2026-01-01T00:00:00Z",
				},
				{
					role: "assistant",
					text: "Published the plan: https://claude.ai/artifact/abc-123",
					at: "2026-01-02T00:00:00Z",
				},
			],
			session,
		);
		expect(links).toEqual([
			{
				kind: "artifact",
				url: "https://claude.ai/artifact/abc-123",
				title: "Published the plan",
				sessionId: "s1",
				project: "-Users-me-dev-app",
				at: Date.parse("2026-01-02T00:00:00Z"),
			},
		]);
	});

	it("names a Notion page from its url and skips bare row links", () => {
		const id = "0123456789abcdef0123456789abcdef";
		const links = libraryLinksIn(
			[
				{
					role: "user",
					text: `See https://www.notion.so/acme/Spot-Instances-${id}.\nhttps://www.notion.so/p/${"f".repeat(32)}`,
					at: null,
				},
			],
			session,
		);
		expect(links.map((l) => [l.kind, l.title, l.at])).toEqual([
			["notion", "Spot Instances", 1],
		]);
	});

	it("skips a Notion chat and a bare link to a block", () => {
		const id = "0123456789abcdef0123456789abcdef";
		expect(
			libraryLinksIn(
				[
					{
						role: "user",
						text: `https://app.notion.com/chat?t=${id} https://app.notion.com/p/${id}#${"f".repeat(32)}`,
						at: null,
					},
				],
				session,
			),
		).toEqual([]);
	});

	it("names an artifact by its first mention or its markdown label", () => {
		const [first] = libraryLinksIn(
			[
				{
					role: "assistant",
					text: "Built it: [Pricing plan](https://claude.ai/artifact/p1)",
					at: "2026-01-01T00:00:00Z",
				},
				{
					role: "assistant",
					text: "1. Share https://claude.ai/artifact/p1 with Alex",
					at: "2026-01-03T00:00:00Z",
				},
			],
			session,
		);
		expect([first?.title, first?.at]).toEqual([
			"Pricing plan",
			Date.parse("2026-01-03T00:00:00Z"),
		]);
	});
});

describe("viewedLinksReader", () => {
	const feed = (lines: unknown[]) => {
		const reader = viewedLinksReader();
		for (const line of lines) {
			const raw = JSON.stringify(line);
			reader.line(raw, () => JSON.parse(raw));
		}
		return reader.links;
	};
	const use = (id: string, name: string, input: unknown = {}) => ({
		type: "assistant",
		message: { content: [{ type: "tool_use", id, name, input }] },
	});
	const result = (id: string, content: unknown) => ({
		type: "user",
		timestamp: "2026-01-03T00:00:00Z",
		message: { content: [{ type: "tool_result", tool_use_id: id, content }] },
	});

	it("keeps the links a read Slack message shared, named by its label", () => {
		const links = feed([
			use("t1", "mcp__claude_ai_Slack__slack_read_thread"),
			result("t1", [
				{
					type: "text",
					text: "Alex: plan is in <https://docs.google.com/document/d/abc/edit|Q3 plan> and <https://github.com/acme/app/pull/7|github.com/acme/app/pull/7> see <https://acme.slack.com/archives/C0123/p1> and https://avatars.example.com/a.png",
				},
			]),
		]);
		expect(links).toEqual([
			{
				url: "https://docs.google.com/document/d/abc/edit",
				title: "Q3 plan",
				via: "Slack",
				at: "2026-01-03T00:00:00Z",
			},
			{
				url: "https://github.com/acme/app/pull/7",
				title: "",
				via: "Slack",
				at: "2026-01-03T00:00:00Z",
			},
		]);
	});

	it("reads Odin's own connection, and skips searches and non-connector tools", () => {
		const links = feed([
			use("t1", "Bash", {
				command:
					"curl -s http://127.0.0.1:1/odin --data-urlencode action=service --data-urlencode service=jira --data-urlencode path=rest/api/3/issue/X-1",
			}),
			result("t1", "see https://example.com/spec"),
			use("t2", "mcp__claude_ai_Notion__notion-search"),
			result("t2", "https://example.com/found"),
			use("t3", "WebFetch"),
			result("t3", "https://example.com/fetched"),
		]);
		expect(links.map((l) => [l.url, l.via])).toEqual([
			["https://example.com/spec", "Jira"],
		]);
	});

	it("drops a tool's own query links, Claude Code's footer and output mixed with gh", () => {
		const links = feed([
			use("t1", "mcp__claude_ai_Datadog__get_datadog_metric"),
			result("t1", [
				{
					type: "text",
					text: "<METADATA>\n  <metrics_explorer_url>https://app.datadoghq.com/metric/explorer?start=1#abc</metrics_explorer_url>\n</METADATA> see https://app.datadoghq.com/dashboard/x-1",
				},
			]),
			use("t2", "mcp__claude_ai_Slack__slack_read_thread"),
			result(
				"t2",
				"🤖 Generated with [Claude Code](https://claude.com/claude-code)",
			),
			use("t3", "Bash", {
				command:
					'curl -s http://127.0.0.1:1/odin --data-urlencode action=service --data-urlencode service=slack --data-urlencode "path=x"\ngh pr view 7 --json body',
			}),
			result("t3", "Jira: [RND-1](https://acme.atlassian.net/browse/RND-1)"),
		]);
		expect(links.map((l) => l.url)).toEqual([
			"https://app.datadoghq.com/dashboard/x-1",
		]);
	});

	it("drops an email's footer and social links, and forgets vague labels", () => {
		const links = feed([
			use("t1", "mcp__claude_ai_Gmail__get_message"),
			result(
				"t1",
				"[Unsubscribe](https://manage.example-lists.com/u?id=1) [Privacy policy](https://example.com/privacy) [Facebook](https://facebook.com/acme) [here](https://example.com/report) [Q3 report](https://example.com/q3) https://acme.list-manage.com/track [Acme Logo](https://acme.example.com/) ![Acme](https://cdn.example.com/i/hero?w=600)",
			),
		]);
		expect(links.map((l) => [l.url, l.title])).toEqual([
			["https://example.com/report", ""],
			["https://example.com/q3", "Q3 report"],
		]);
	});

	it("drops a mail's tracking, signature and secret links, and keeps the pages", () => {
		const links = feed([
			use("t1", "mcp__claude_ai_Gmail__get_message"),
			result(
				"t1",
				[
					"https://e.customeriomail.com/e/c/abc",
					"https://tracking.example.com/l/1",
					"https://go.example.com/wf/open?upn=1",
					"https://mail.google.com/mail/#all/thread-f:1",
					"https://groups.google.com/a/example.com/d/msgid/team/1",
					"https://fonts.googleapis.com/css?family=Roboto",
					"https://images.example.com/logo.png%201_x",
					"https://acme.example.com/?utm_source=emailsig",
					"https://example.com/blog?utm_campaign=footer",
					"https://www.linkedin.com/company/acme/",
					"https://www.youtube.com/channel/UC0123",
					"https://www.google.com/maps/search/1+Main+St",
					"https://example.com/contact-us/",
					"https://signin.example.com/platform/resetpassword?h=1",
					"https://cfp.example.com/#/activate?key=abc",
					"https://share.1password.com/s#abc",
					"https://github.com/signup",
					"https://www.linkedin.com/comm/in/alex?lipi=x",
					"https://www.google.com/url?q=https://example.com/invite",
					"https://github.com/settings/notifications?email_token=x",
					"https://github.com/acme/app/pull/new/feat/x",
					"https://example.com/releases/app-1.0.pkg",
					"https://github.com/acme/app/pull/7",
					"https://example.com/help/billing?utm_campaign=launch",
				].join(" "),
			),
			use("t2", "mcp__claude_ai_Slack__slack_read_thread"),
			result(
				"t2",
				"https://conf.example.com/ https://oauth@github.com/acme/app.git https://github.com/acme/app/pull/$" +
					"{number} https://w",
			),
		]);
		expect(links.map((l) => l.url)).toEqual([
			"https://github.com/acme/app/pull/7",
			"https://example.com/help/billing?utm_campaign=launch",
			"https://conf.example.com/",
		]);
	});

	it("lists them as rows, a Notion page by its title", () => {
		const id = "0123456789abcdef0123456789abcdef";
		const rows = viewedLibraryLinks(
			[
				{ url: "https://example.com/x", title: "", via: "Gmail", at: null },
				{
					url: `https://www.notion.so/p/${"f".repeat(32)}`,
					title: "",
					via: "Notion",
					at: null,
				},
				{
					url: `https://www.notion.so/acme/Roadmap-${id}`,
					title: "",
					via: "Slack",
					at: null,
				},
			],
			session,
		);
		expect(rows.map((r) => [r.kind, r.title, r.via])).toEqual([
			["link", "", "Gmail"],
			["notion", "Roadmap", "Slack"],
		]);
	});
});

describe("a shared link's name", () => {
	const share = (text: string) => {
		const reader = viewedLinksReader();
		for (const block of [
			{
				type: "tool_use",
				id: "t",
				name: "mcp__claude_ai_Slack__slack_read_thread",
			},
			{ type: "tool_result", tool_use_id: "t", content: text },
		]) {
			const raw = JSON.stringify({ message: { content: [block] } });
			reader.line(raw, () => JSON.parse(raw));
		}
		return reader.links.map((l) => l.title || l.said);
	};
	const url = "https://claude.ai/artifact/aB3?sk=k-1";
	const short = `<${url}|claude.ai/artifact/…?sk=…>`;

	it("is never its own shortened address, but what the message said", () => {
		expect(share(`> Rollout, step one. Full plan for Q3: ${short}`)).toEqual([
			"Full plan for Q3",
		]);
		expect(
			share(`Text: \n> Search service HLD\n> ${short}\n> thoughts?`),
		).toEqual(["Search service HLD"]);
		expect(share(`> ${short} is the new onboarding flow`)).toEqual([
			"is the new onboarding flow",
		]);
		expect(
			share(
				`> Slides for tomorrow:\n> • Search\n> • Billing fixes\n> ${short}`,
			),
		).toEqual(["Slides for tomorrow"]);
	});

	it("reads a message inside JSON, and never another message or a header", () => {
		expect(
			share(JSON.stringify({ ts: "1", text: `The new flow\n${short}` })),
		).toEqual(["The new flow"]);
		expect(share(`Message TS: 1 from Alex Jones\n> ${short}`)).toEqual([
			undefined,
		]);
	});

	it("leaves out who sent it and when", () => {
		expect(share(`alex 2026-01-03T00:00:00Z The new flow ${short}`)).toEqual([
			"The new flow",
		]);
		expect(
			share(`Another message here\nalex 2026-01-03T00:00:00Z ${short}`),
		).toEqual([undefined]);
	});

	it("keeps a real label over the words around it", () => {
		expect(share(`> I built <${url}|Team map> for us`)).toEqual(["Team map"]);
		expect(
			share(`> The insight page <https://example.com/a|rec-1a2b3c4d>`),
		).toEqual(["The insight page"]);
	});

	it("drops a shared key and a shortened label from a session's line", () => {
		const title = (text: string) =>
			libraryLinksIn([{ role: "assistant", text, at: null }], session)[0]
				?.title;
		expect(title(`The plan: ${url}`)).toBe("The plan");
		expect(title(`The plan: [claude.ai/artifact/…](${url})`)).toBe("The plan");
	});
});

describe("artifactTitlesReader", () => {
	const feed = (lines: unknown[]) => {
		const reader = artifactTitlesReader();
		for (const line of lines) {
			const raw = JSON.stringify(line);
			reader.line(raw, () => JSON.parse(raw));
		}
		return Object.fromEntries(reader.titles);
	};
	const use = (id: string, name: string, input: unknown = {}) => ({
		message: { content: [{ type: "tool_use", id, name, input }] },
	});
	const result = (id: string, content: unknown) => ({
		message: { content: [{ type: "tool_result", tool_use_id: id, content }] },
	});

	it("names artifacts by a publish's title and a listing's titles", () => {
		expect(
			feed([
				use("t1", "mcp__claude-artifacts__publish_version", {
					title: "Q3 plan",
				}),
				result("t1", '{"slug":"s","url":"https://claude.ai/artifact/aaa"}'),
				use("t2", "mcp__claude-artifacts__list_artifacts"),
				result("t2", [
					{ type: "text", text: "<artifact-content-authored-by-others/>" },
					{
						type: "text",
						text: '{"artifacts":[{"title":"<untrusted-document-1f>Roadmap</untrusted-document-1f>","url":"https://claude.ai/code/artifact/bbb"},{"title":"Docs","type_url":"https://claude.ai/artifact/ccc"}]}',
					},
				]),
				use("t3", "mcp__claude_ai_Slack__slack_read_thread", { title: "x" }),
				result(
					"t3",
					'{"title":"Not this","url":"https://claude.ai/artifact/ddd"}',
				),
			]),
		).toEqual({ aaa: "Q3 plan", bbb: "Roadmap" });
	});
});
