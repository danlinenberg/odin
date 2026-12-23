import { cn } from "@odin/ui/utils";
import { memo, useRef } from "react";
import ReactMarkdown, {
	type Components,
	defaultUrlTransform,
} from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { rehypeEmoji } from "renderer/lib/emoji";
import { SlackEmoji } from "renderer/lib/SlackEmoji";
import { useMarkdownStyle } from "renderer/stores";
import { fileHref, isPathCode, pathsInText } from "shared/file-paths";
import type { PluggableList } from "unified";
import { SelectionContextMenu } from "./components";
import { defaultConfig } from "./styles/default/config";
import { tufteConfig } from "./styles/tufte/config";

/** GFM without single-tilde strikethrough, so "~$10k ... ~$14k" stays text; "~~x~~" still strikes. */
export const remarkPlugins: PluggableList = [
	[remarkGfm, { singleTilde: false }],
];

type MdNode = { type: string; value?: string; children?: MdNode[] };

/**
 * Tags in a typed message as the text they are. The sanitizer drops them with
 * everything inside, so a message wrapped in one (another agent's, a pasted
 * XML) showed as an empty bubble.
 */
export const remarkTagsAsText = () => (tree: MdNode) => {
	const walk = (node: MdNode) => {
		node.children = node.children?.map((child) => {
			if (child.type !== "html") {
				walk(child);
				return child;
			}
			const text = { type: "text", value: child.value };
			// A block of its own needs a paragraph to keep its line breaks.
			return ["root", "blockquote", "listItem"].includes(node.type)
				? { type: "paragraph", children: [text] }
				: text;
		});
	};
	walk(tree);
};
const typedRemarkPlugins: PluggableList = [...remarkPlugins, remarkTagsAsText];

/** Images saved to ~/.odin/attachments (SafeImage allows the scheme too). */
const ATTACHMENT_SCHEME = "odin-attachment";

/** An image path an agent wrote, e.g. a screenshot it saved: main serves it under the scheme. */
const LOCAL_IMAGE = /^(?:file:\/\/)?(\/[^?#]+\.(?:png|jpe?g|gif|webp))$/i;

/** An image pasted into a GitHub comment: a private repo's needs GitHub sign-in, which main has. */
const GITHUB_ASSET =
	/^https:\/\/github\.com\/user-attachments\/assets\/[\w-]+$/;

const safeDecode = (value: string) => {
	try {
		return decodeURI(value);
	} catch {
		return value;
	}
};

/** react-markdown and rehype-sanitize both drop unknown schemes; keep ours. */
export const keepAttachmentUrls = (url: string, key?: string) => {
	if (url.startsWith(`${ATTACHMENT_SCHEME}://`)) return url;
	const localPath = key === "src" && url.match(LOCAL_IMAGE)?.[1];
	if (key === "src" && GITHUB_ASSET.test(url))
		return `${ATTACHMENT_SCHEME}://github/${encodeURIComponent(url)}`;
	if (localPath)
		return `${ATTACHMENT_SCHEME}://local${encodeURI(safeDecode(localPath))}`;
	// A file an agent links to (a report it saved): main opens it on click.
	if (key === "href" && url.startsWith("file:///")) return url;
	return defaultUrlTransform(url);
};

export const sanitizeSchema = {
	...defaultSchema,
	protocols: {
		...defaultSchema.protocols,
		src: [...(defaultSchema.protocols?.src ?? []), ATTACHMENT_SCHEME],
		href: [...(defaultSchema.protocols?.href ?? []), "file"],
	},
};

/** Text blocks that read right-to-left when their first letter is Hebrew. */
const TEXT_BLOCKS = new Set([
	"p",
	"li",
	"ul",
	"ol",
	"blockquote",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"th",
	"td",
]);

type HastNode = {
	type: string;
	tagName?: string;
	properties?: Record<string, unknown>;
	children?: HastNode[];
	value?: string;
};

const pathLink = (path: string, shown: HastNode): HastNode => ({
	type: "element",
	tagName: "a",
	properties: { href: fileHref(path), title: "Open the file" },
	children: [shown],
});

/** Links the local paths an agent writes, in its text and as `code`; the chat opens them. */
export const rehypeFilePaths = () => (tree: HastNode) => {
	const walk = (node: HastNode) => {
		node.children = node.children?.flatMap((child): HastNode[] => {
			if (child.type === "text") {
				const text = child.value ?? "";
				const out: HastNode[] = [];
				let last = 0;
				for (const { start, end } of pathsInText(text)) {
					const path = text.slice(start, end);
					out.push(
						{ type: "text", value: text.slice(last, start) },
						pathLink(path, { type: "text", value: path }),
					);
					last = end;
				}
				return last
					? [...out, { type: "text", value: text.slice(last) }]
					: [child];
			}
			if (child.tagName === "code") {
				const code = child.children?.[0]?.value ?? "";
				return [isPathCode(code) ? pathLink(code, child) : child];
			}
			if (child.tagName !== "a" && child.tagName !== "pre") walk(child);
			return [child];
		});
	};
	walk(tree);
};

/** dir="auto" on each text block, so a Hebrew reply reads right-to-left, paragraph by paragraph. */
export const rehypeAutoDir = () => (tree: HastNode) => {
	const walk = (node: HastNode) => {
		if (node.type === "element" && TEXT_BLOCKS.has(node.tagName ?? ""))
			node.properties = { ...node.properties, dir: "auto" };
		node.children?.forEach(walk);
	};
	walk(tree);
};

/** Draws the names `rehypeEmoji` left: a custom Slack emoji as its picture. */
const EmojiSpan: Components["span"] = ({ node, ...props }) => {
	const name = node?.properties.dataSlackEmoji;
	return typeof name === "string" ? (
		<SlackEmoji name={name} />
	) : (
		<span {...props} />
	);
};

const styleConfigs = {
	default: defaultConfig,
	tufte: tufteConfig,
} as const;

interface MarkdownRendererProps {
	content: string;
	style?: keyof typeof styleConfigs;
	className?: string;
	/** With allowHtml off: link local file paths (`#file=`): only where a click handler opens them. */
	linkPaths?: boolean;
	/** Parse raw inline HTML. Disable for remote/untrusted content (e.g. server-driven notices). */
	allowHtml?: boolean;
	/** With allowHtml off: show tags as text, not nothing - for what a person or an agent typed. */
	tagsAsText?: boolean;
}

/**
 * Memoized: parsing is the expensive part, and a chat re-renders its replies
 * on every poll with the same text.
 */
export const MarkdownRenderer = memo(function MarkdownRenderer({
	content,
	style: styleProp,
	className,
	linkPaths = false,
	allowHtml = true,
	tagsAsText = false,
}: MarkdownRendererProps) {
	const globalStyle = useMarkdownStyle();
	const style = styleProp ?? globalStyle;
	const config = styleConfigs[style];
	const articleRef = useRef<HTMLElement | null>(null);

	return (
		<SelectionContextMenu selectAllContainerRef={articleRef}>
			<div
				className={cn(
					"markdown-renderer h-full overflow-y-auto select-text",
					config.wrapperClass,
					className,
				)}
			>
				<article ref={articleRef} className={config.articleClass}>
					<ReactMarkdown
						remarkPlugins={tagsAsText ? typedRemarkPlugins : remarkPlugins}
						rehypePlugins={
							allowHtml
								? [
										rehypeRaw,
										[rehypeSanitize, sanitizeSchema],
										rehypeAutoDir,
										rehypeEmoji,
									]
								: [
										[rehypeSanitize, sanitizeSchema],
										rehypeAutoDir,
										...(linkPaths ? [rehypeFilePaths] : []),
										rehypeEmoji,
									]
						}
						urlTransform={keepAttachmentUrls}
						components={{ ...config.components, span: EmojiSpan }}
					>
						{content}
					</ReactMarkdown>
				</article>
			</div>
		</SelectionContextMenu>
	);
});
