import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { AllItem } from "./all-items";
import { Linked, TaskDetails } from "./TaskDetails";

describe("Linked", () => {
	it("links bare URLs and leaves trailing punctuation outside", () => {
		const html = renderToStaticMarkup(
			<Linked text="See https://github.com/a/b/pull/1, then (https://x.io/y)." />,
		);
		expect(html).toContain('href="https://github.com/a/b/pull/1"');
		expect(html).toContain('href="https://x.io/y"');
		expect(html).toContain("</a>, then (");
	});
});

describe("TaskDetails body", () => {
	const html = (source: string) =>
		renderToStaticMarkup(
			<TaskDetails
				item={
					{
						source,
						title: "Task",
						body: "## At a glance\n- **Size:** 7 files <b>",
						details: [],
					} as unknown as AllItem
				}
			/>,
		);

	it("draws a GitHub body's markdown", () => {
		expect(html("GitHub")).toContain("At a glance</h2>");
		expect(html("GitHub")).toContain("<strong>Size:</strong>");
	});

	it("keeps a plain text source's body as it was written", () => {
		expect(html("Slack")).toContain(
			"## At a glance\n- **Size:** 7 files &lt;b&gt;",
		);
	});
});
