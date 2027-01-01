import { type ReactNode, useState } from "react";
import { SafeImage } from "renderer/components/MarkdownRenderer/components";
import { keepAttachmentUrls } from "renderer/components/MarkdownRenderer/MarkdownRenderer";
import { getImageMimeType } from "shared/file-types";
import { messageAttachments, withoutAttachments } from "../board/ChatView";
import { attachmentSrc } from "../components/TaskBox";

/** An image a text embeds: as Markdown, or as the HTML GitHub writes. */
const EMBEDDED =
	/!\[[^\]]*\]\(((?:https:\/\/|odin-attachment:\/\/|\/)[^)\s]+)\)|<img\b[^>]*?\bsrc="((?:https:\/\/|odin-attachment:\/\/)[^"]+)"[^>]*>/g;

/**
 * A text apart: its words, and the images it embeds or names by path. One in
 * `broken` could not be drawn, so it stays in the words.
 */
export function splitPictures(
	text: string,
	broken: ReadonlySet<string> = new Set(),
): { words: string; images: string[] } {
	const images = new Set<string>();
	const words = text.replace(EMBEDDED, (whole, markdown, html) => {
		const src = keepAttachmentUrls(markdown ?? html, "src");
		if (!src || broken.has(src)) return whole;
		images.add(src);
		return "";
	});
	const paths = messageAttachments(words).filter(
		(path) => getImageMimeType(path) && !broken.has(attachmentSrc(path)),
	);
	for (const path of paths) images.add(attachmentSrc(path));
	return {
		words: withoutAttachments(words, new Set(paths)).trim(),
		images: [...images],
	};
}

/** A text with its images drawn above it, where their paths would be noise. */
export function WithPictures({
	text,
	image,
	children,
}: {
	text: string;
	/** One that came beside the text. */
	image?: string;
	children: (words: string) => ReactNode;
}) {
	const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
	const { words, images } = splitPictures(text, broken);
	return (
		<>
			<Pictures
				images={image ? [image, ...images] : images}
				onBroken={(src) => setBroken((old) => new Set(old).add(src))}
			/>
			{words && children(words)}
		</>
	);
}

/** Thumbnails in a row; a click makes one large. */
export function Pictures({
	images,
	onBroken,
}: {
	images: string[];
	onBroken?: (src: string) => void;
}) {
	return (
		images.length > 0 && (
			<div data-unfolds className="mt-1 flex flex-wrap gap-2">
				{images.map((src) => (
					<SafeImage
						key={src}
						src={src}
						alt="Attached"
						className=""
						onError={() => onBroken?.(src)}
					/>
				))}
			</div>
		)
	);
}
