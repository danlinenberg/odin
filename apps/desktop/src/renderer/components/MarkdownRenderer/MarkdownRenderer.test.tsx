import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import { SafeImage } from "./components";
import {
	keepAttachmentUrls,
	rehypeAutoDir,
	remarkPlugins,
	remarkTagsAsText,
	sanitizeSchema,
} from "./MarkdownRenderer";

test("keeps an odin-attachment image and still drops javascript: links", () => {
	const html = renderToStaticMarkup(
		<ReactMarkdown
			rehypePlugins={[[rehypeSanitize, sanitizeSchema]]}
			urlTransform={keepAttachmentUrls}
		>
			{"![pill](odin-attachment://file/a.png) [x](javascript:alert(1))"}
		</ReactMarkdown>,
	);
	expect(html).toContain('src="odin-attachment://file/a.png"');
	expect(html).not.toContain("javascript:");
});

test("serves an agent's local image path through the attachment scheme", () => {
	const html = renderToStaticMarkup(
		<ReactMarkdown
			rehypePlugins={[[rehypeSanitize, sanitizeSchema]]}
			urlTransform={keepAttachmentUrls}
		>
			{
				"![shot](/private/tmp/qa/after%20click.png) ![doc](/etc/passwd) [link](/tmp/a.png)"
			}
		</ReactMarkdown>,
	);
	expect(html).toContain(
		'src="odin-attachment://local/private/tmp/qa/after%20click.png"',
	);
	expect(html).toContain('src="/etc/passwd"');
	expect(html).toContain('href="/tmp/a.png"');
});

test("keeps a file:// link an agent wrote so a click can open it", () => {
	const html = renderToStaticMarkup(
		<ReactMarkdown
			rehypePlugins={[[rehypeSanitize, sanitizeSchema]]}
			urlTransform={keepAttachmentUrls}
		>
			{"[plan](file:///Users/me/Desktop/AI%20EDP%20Plan.numbers)"}
		</ReactMarkdown>,
	);
	expect(html).toContain(
		'href="file:///Users/me/Desktop/AI%20EDP%20Plan.numbers"',
	);
});

test("shows an image as a thumbnail that a click enlarges", () => {
	const html = renderToStaticMarkup(<SafeImage src="https://x.test/a.png" />);
	expect(html).toContain("cursor-zoom-in");
	expect(html).toContain("max-h-40 max-w-60");
});

test("each text block picks its own direction, code stays left-to-right", () => {
	const html = renderToStaticMarkup(
		<ReactMarkdown rehypePlugins={[rehypeAutoDir]}>
			{"שלום עולם\n\n- פריט\n\n```\ncode\n```"}
		</ReactMarkdown>,
	);
	expect(html).toContain('<p dir="auto">שלום עולם</p>');
	expect(html).toContain('<ul dir="auto">');
	expect(html).toContain('<li dir="auto">');
	expect(html).toContain("<pre><code>");
});

test("a single tilde stays text, a double tilde still strikes", () => {
	const html = renderToStaticMarkup(
		<ReactMarkdown remarkPlugins={remarkPlugins}>
			{"~$10k/mo and (~$14k/mo), ~~gone~~"}
		</ReactMarkdown>,
	);
	expect(html).toContain("~$10k/mo and (~$14k/mo)");
	expect(html).toContain("<del>gone</del>");
});

test("serves a GitHub comment image through main, which is signed in", () => {
	const html = renderToStaticMarkup(
		<ReactMarkdown
			rehypePlugins={[[rehypeSanitize, sanitizeSchema]]}
			urlTransform={keepAttachmentUrls}
		>
			{
				"![tab](https://github.com/user-attachments/assets/1a2b-3c) [pr](https://github.com/user-attachments/assets/1a2b-3c)"
			}
		</ReactMarkdown>,
	);
	expect(html).toContain(
		'src="odin-attachment://github/https%3A%2F%2Fgithub.com%2Fuser-attachments%2Fassets%2F1a2b-3c"',
	);
	expect(html).toContain(
		'href="https://github.com/user-attachments/assets/1a2b-3c"',
	);
});

test("shows a message wrapped in a tag as text instead of an empty bubble", () => {
	const show = (text: string) =>
		renderToStaticMarkup(
			<ReactMarkdown
				remarkPlugins={[remarkTagsAsText]}
				rehypePlugins={[[rehypeSanitize, sanitizeSchema]]}
			>
				{text}
			</ReactMarkdown>,
		);
	const html = show(
		'<agent-message from="lead">\nMerge the PR now.\n\nThen **report**.\n</agent-message>',
	);
	expect(html).toContain("Merge the PR now.");
	expect(html).toContain("<strong>report</strong>");
	expect(show("a List<string> <img src=x onerror=alert(1)>")).toBe(
		"<p>a List&lt;string&gt; &lt;img src=x onerror=alert(1)&gt;</p>",
	);
	expect(show("**<b>** x")).toBe("<p><strong>&lt;b&gt;</strong> x</p>");
});
