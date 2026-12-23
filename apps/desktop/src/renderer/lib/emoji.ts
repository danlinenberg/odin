import shortcodes from "emojibase-data/en/shortcodes/iamcal.json";

/**
 * `:pray:` → 🙏. Slack and GitHub both send shortcodes in message text, and a
 * card that reads "can you help? :point_up::pray:" makes you decode it.
 *
 * iamcal is the shortcode set Slack itself uses; GitHub's overlaps almost
 * entirely.
 */
const BY_SHORTCODE = new Map<string, string>(
	Object.entries(shortcodes as Record<string, string | string[]>).flatMap(
		([hexcode, names]) => {
			const emoji = hexcode
				.split("-")
				.map((point) => String.fromCodePoint(Number.parseInt(point, 16)))
				.join("");
			// Legacy BMP symbols (☝, ☀, ❤) default to the thin text glyph - the
			// variation selector is what asks for the colour emoji. Sequences
			// already carry theirs.
			const shown =
				!hexcode.includes("-") && Number.parseInt(hexcode, 16) <= 0xffff
					? `${emoji}\uFE0F`
					: emoji;
			return [names].flat().map((name) => [name, shown] as const);
		},
	),
);

export function emojify(text: string): string {
	return text.replace(
		/:([a-z0-9_+-]+):/gi,
		(match, name: string) => BY_SHORTCODE.get(name.toLowerCase()) ?? match,
	);
}

type HastNode = {
	type: string;
	tagName?: string;
	properties?: Record<string, unknown>;
	children?: HastNode[];
	value?: string;
};

/** `:name:`, but not one with a word on both sides ("db:key:value"). */
const IN_PROSE = /((?<!\w):[\w+-]+:|:[\w+-]+:(?!\w))/;

/** Code, link text (often a URL) and quotes (drafts to copy) keep what was written. */
const AS_WRITTEN = new Set(["code", "pre", "a", "blockquote"]);

/**
 * `emojify` for a markdown message. A name that is no standard emoji becomes a
 * `<span data-slack-emoji>` around the same text, for a renderer that can draw
 * the workspace's custom ones.
 */
export const rehypeEmoji = () => (tree: HastNode) => {
	const walk = (node: HastNode) => {
		node.children = node.children?.flatMap((child): HastNode[] => {
			if (child.type !== "text") {
				if (!AS_WRITTEN.has(child.tagName ?? "")) walk(child);
				return [child];
			}
			return (child.value ?? "").split(IN_PROSE).map((part, i) => {
				const text = { type: "text", value: i % 2 ? emojify(part) : part };
				return i % 2 && text.value === part
					? {
							type: "element",
							tagName: "span",
							properties: { dataSlackEmoji: part.slice(1, -1) },
							children: [text],
						}
					: text;
			});
		});
	};
	walk(tree);
};
