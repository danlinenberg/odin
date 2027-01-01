import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createProfile,
	setActiveProfile,
	updateOdinConfig,
} from "../odin-config";
import { createNotionRouter } from "./index";

const dir = mkdtempSync(join(tmpdir(), "notion-profiles-"));
const configBefore = process.env.ODIN_CONFIG_PATH;
process.env.ODIN_CONFIG_PATH = join(dir, "odin.json");
const originalFetch = globalThis.fetch;
afterAll(() => {
	globalThis.fetch = originalFetch;
	if (configBefore === undefined) delete process.env.ODIN_CONFIG_PATH;
	else process.env.ODIN_CONFIG_PATH = configBefore;
	rmSync(dir, { recursive: true, force: true });
});

/** A Notion where each account sees one task database, named after its token. */
function mockNotion() {
	globalThis.fetch = (async (url: string, init?: RequestInit) => {
		const token = new Headers(init?.headers)
			.get("Authorization")
			?.replace("Bearer ", "");
		const people = { Owner: { type: "people", people: [{ id: "me" }] } };
		const answer = () => {
			if (url.endsWith("/users/me"))
				return { bot: { owner: { user: { id: "me" } } } };
			if (url.endsWith(`/databases/${token}/query`))
				return {
					results: [
						{
							id: `page-${token}`,
							url: `https://notion.example.com/${token}`,
							properties: people,
						},
					],
				};
			if (
				url.endsWith("/search") &&
				String(init?.body).includes('"value":"database"')
			)
				return {
					results: [
						{
							id: token,
							properties: { ...people, Status: { type: "status" } },
						},
					],
				};
			return { results: [] };
		};
		return Response.json(answer());
	}) as typeof fetch;
}

test("each profile gets the tasks of its own Notion", async () => {
	mockNotion();
	const notion = createNotionRouter().createCaller({});
	const tasks = async () =>
		(await notion.queryDatabase({ databaseId: "", mentions: true })).rows.map(
			(row) => row.pageId,
		);

	updateOdinConfig({ notionToken: "first" });
	expect(await tasks()).toEqual(["page-first"]);

	setActiveProfile(createProfile("Second").id);
	updateOdinConfig({ notionToken: "second" });
	expect(await tasks()).toEqual(["page-second"]);
});
