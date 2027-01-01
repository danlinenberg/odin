import { expect, test } from "bun:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { refreshAfterConnect } from "./useOdinProfile";

/** A feed on screen: how often it was fetched, and the rows it shows now. */
async function feed(client: QueryClient, path: string[], fails = false) {
	const state = { fetches: 0 };
	const observer = new QueryObserver(client, {
		queryKey: [path],
		retry: false,
		queryFn: async () => {
			state.fetches++;
			if (fails) throw new Error("signed out");
			return "rows";
		},
	});
	observer.subscribe(() => {});
	await Bun.sleep(1);
	return { state, rows: () => client.getQueryData([path]) };
}

test("connecting an app starts its feed over and keeps the others' rows", async () => {
	const client = new QueryClient();
	const slack = await feed(client, ["slack", "reactions"]);
	const jira = await feed(client, ["work", "myJiraIssues"]);
	const github = await feed(client, ["work", "myPullRequests"], true);
	const notion = await feed(client, ["notion", "queryDatabase"]);
	const terminal = await feed(client, ["terminal", "list"]);

	refreshAfterConnect(client, "notion");
	expect(notion.rows()).toBeUndefined();
	expect(jira.rows()).toBe("rows");
	expect(slack.rows()).toBe("rows");
	await Bun.sleep(1);
	expect(notion.rows()).toBe("rows");
	expect(notion.state.fetches).toBe(2);
	expect(jira.state.fetches).toBe(2);
	expect(github.state.fetches).toBe(2);
	// A Slack sync is slow and rate limited: only connecting Slack starts one.
	expect(slack.state.fetches).toBe(1);
	expect(terminal.state.fetches).toBe(1);

	refreshAfterConnect(client, "slack");
	expect(slack.rows()).toBeUndefined();
	await Bun.sleep(1);
	expect(slack.state.fetches).toBe(2);
	client.clear();
});
