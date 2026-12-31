import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PullRequestHover } from "./PullRequestHover";

const render = (href: string) =>
	renderToStaticMarkup(
		<PullRequestHover href={href}>
			<a href={href}>#45</a>
		</PullRequestHover>,
	);

test("a pull request link opens a card and stays the same link", () => {
	for (const tail of ["", "/files", "#discussion_r1"]) {
		const html = render(`https://github.com/acme/web/pull/45${tail}`);
		expect(html).toContain('data-slot="hover-card-trigger"');
		expect(html).toContain(`href="https://github.com/acme/web/pull/45${tail}"`);
	}
});

test("any other link has no card", () => {
	for (const href of [
		"https://github.com/acme/web/issues/45",
		"https://github.com/acme/web/pulls",
		"https://example.com/?u=https://github.com/acme/web/pull/45",
	])
		expect(render(href)).toBe(`<a href="${href}">#45</a>`);
});
