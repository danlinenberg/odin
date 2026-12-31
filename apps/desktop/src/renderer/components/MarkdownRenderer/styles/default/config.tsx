import { cn } from "@odin/ui/utils";
import {
	CodeBlock,
	PullRequestHover,
	QuoteBlock,
	SafeImage,
} from "../../components";
import type { MarkdownStyleConfig } from "../types";
import "./default.css";

export const defaultConfig: MarkdownStyleConfig = {
	wrapperClass: "default-markdown",
	articleClass: "px-8 py-6 max-w-none",
	components: {
		code: ({ className, children, node }) => (
			<CodeBlock className={className} node={node}>
				{children}
			</CodeBlock>
		),
		table: ({ children }) => (
			<div className="overflow-x-auto my-4">
				<table className="w-max min-w-full divide-y divide-border">
					{children}
				</table>
			</div>
		),
		th: ({ children }) => (
			<th className="px-4 py-2 text-left text-sm font-semibold bg-muted align-top">
				{children}
			</th>
		),
		td: ({ children }) => (
			<td className="px-4 py-2 text-sm border-t border-border align-top">
				{children}
			</td>
		),
		blockquote: ({ children }) => <QuoteBlock>{children}</QuoteBlock>,
		// A Hebrew paragraph or item reads right-to-left; English stays as it is.
		p: ({ children }) => <p dir="auto">{children}</p>,
		a: ({ href, children }) => (
			<PullRequestHover href={href}>
				<a
					href={href}
					className="text-link underline underline-offset-2 hover:text-link/80"
					target="_blank"
					rel="noopener noreferrer"
				>
					{children}
				</a>
			</PullRequestHover>
		),
		img: ({ src, alt }) => <SafeImage src={src} alt={alt} />,
		hr: () => <hr className="my-8 border-border" />,
		li: ({ children, className }) => {
			const isTaskItem = className?.includes("task-list-item");
			return (
				<li
					dir="auto"
					className={cn(isTaskItem && "list-none flex items-start gap-2")}
				>
					{children}
				</li>
			);
		},
	},
};
