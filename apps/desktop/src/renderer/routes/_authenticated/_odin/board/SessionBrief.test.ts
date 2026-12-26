import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PrLine } from "./SessionBrief";

// A tooltip opens through the props it puts on its trigger: dropped, hovering
// the PR showed nothing.
test("a PR's button carries the props of the tooltip around it", () => {
	const html = renderToStaticMarkup(
		createElement(PrLine, {
			pr: {
				url: "https://github.com/acme/app/pull/1",
				repo: "acme/app",
				number: 1,
			},
			status: null,
			"data-state": "closed",
		} as React.ComponentProps<typeof PrLine>),
	);
	expect(html).toContain('data-state="closed"');
});
