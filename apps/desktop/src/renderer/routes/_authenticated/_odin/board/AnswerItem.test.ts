import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { AnswerItem } from "./AnswerItem";

const queryClient = new QueryClient();
const client = electronTrpc.createClient({ links: [] });

const render = (item: string) => {
	const row = createElement(AnswerItem, { paneId: "p1", item, number: 1 });
	return renderToStaticMarkup(
		createElement(
			electronTrpc.Provider,
			{ client, queryClient } as React.ComponentProps<
				typeof electronTrpc.Provider
			>,
			createElement(QueryClientProvider, { client: queryClient }, row),
		),
	);
};

/** The labels of an item's buttons, in order. */
const buttons = (item: string) =>
	[...render(item).matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map(
		(m) => m[1],
	);

test("each kind of item gets the buttons that answer it", () => {
	expect(buttons("Pick the format [CSV | A page]")).toEqual([
		"CSV",
		"A page",
		"Send",
	]);
	expect(buttons("Approve the reply to Alex")).toEqual(["Approve", "Send"]);
	expect(buttons("Merge PR #12")).toEqual(["Do it", "Send"]);
	expect(buttons("Sign in to the admin page (you only)")).toEqual(["Send"]);
});

test("a sign-in in Odin's browser gets a Sign in button, marked (you only) or not", () => {
	for (const end of ["", " (you only)"])
		expect(
			buttons(
				`Sign in to Acme in Odin's browser: https://acme.example.com/admin${end}`,
			).slice(1),
		).toEqual(["Sign in", "Send"]);
});

test("a link in the item opens by its short name", () => {
	expect(buttons("Merge https://github.com/acme/web/pull/2.")).toEqual([
		"web #2",
		"Do it",
		"Send",
	]);
});

test("a link in the item gives its address to the right-click menu", () => {
	expect(render("Check https://console.example.com/usage")).toContain(
		'data-href="https://console.example.com/usage"',
	);
});

test("a PR link in the item shows the PR's state and checks", () => {
	const seed = (number: number, status: object) => {
		const url = `https://github.com/acme/web/pull/${number}`;
		queryClient.setQueryData(
			[
				["terminal", "pullRequestStates"],
				{ input: { urls: [url] }, type: "query" },
			],
			{ [url]: { pending: [], failed: [], passed: 0, ...status } },
		);
		return url;
	};
	const open = render(`Review ${seed(3, { state: "OPEN", passed: 7 })}`);
	expect(open).toContain(">open<");
	expect(open).toContain(">✓ 7<");
	expect(
		render(`Merge [the fix](${seed(4, { state: "OPEN", approved: true })})`),
	).toContain(">approved<");
	expect(render(`Merge ${seed(5, { state: "MERGED" })}`)).toContain(">merged<");
	expect(
		render(`Finish ${seed(6, { state: "OPEN", isDraft: true })}`),
	).toContain(">draft<");
});
