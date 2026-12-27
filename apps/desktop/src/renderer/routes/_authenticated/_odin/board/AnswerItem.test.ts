import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { AnswerItem } from "./AnswerItem";

const queryClient = new QueryClient();
const client = electronTrpc.createClient({ links: [] });

/** The labels of an item's buttons, in order. */
const buttons = (item: string) => {
	const row = createElement(AnswerItem, { paneId: "p1", item, number: 1 });
	const html = renderToStaticMarkup(
		createElement(
			electronTrpc.Provider,
			{ client, queryClient } as React.ComponentProps<
				typeof electronTrpc.Provider
			>,
			createElement(QueryClientProvider, { client: queryClient }, row),
		),
	);
	return [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
};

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

test("a link in the item opens by its short name", () => {
	expect(buttons("Merge https://github.com/acme/web/pull/2.")).toEqual([
		"web #2",
		"Do it",
		"Send",
	]);
});
