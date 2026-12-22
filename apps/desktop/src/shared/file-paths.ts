/**
 * Local file paths in an agent's text, for the chat to link. Pure.
 */

/** Where a path has to start to be one: "/api/users" in a sentence is a route, not a file. */
const ROOT =
	"(?:~|/(?:Users|home|root|tmp|private|var|Volumes|mnt|opt))/|[A-Za-z]:\\\\";

/** A path in a sentence: up to a space or a character that ends one. */
const IN_TEXT = new RegExp(
	`(?<![\\w./:~\\\\*-])(?:${ROOT})[^\\s"'\`<>|*?(){}\\[\\],;]+`,
	"g",
);

/** `code` that is one path and nothing else; its spaces belong to it, a flag's don't. */
const WHOLE = new RegExp(`^(?:${ROOT})[^\\n"'\`<>|*?{}]+$`);

/** Where the paths in a sentence are, without the punctuation that ends it. */
export function pathsInText(text: string): { start: number; end: number }[] {
	return [...text.matchAll(IN_TEXT)].map((match) => ({
		start: match.index,
		end: match.index + match[0].replace(/[.:!…]+$/, "").length,
	}));
}

/** Whether a piece of `code` is a path: not a command that starts with one. */
export function isPathCode(code: string): boolean {
	return WHOLE.test(code) && !/\s(?:-|&&|\/|~)/.test(code);
}

/** The path without the line an agent adds to it: "/tmp/a.ts:12:3". */
export const withoutLine = (path: string): string =>
	path.replace(/(?::\d+(?:-\d+)?){1,2}$/, "");

const FILE_HREF = "#file=";

export const fileHref = (path: string): string =>
	`${FILE_HREF}${encodeURIComponent(withoutLine(path))}`;

/** The path a clicked `#file=` link names. */
export function fileTarget(href: string | null | undefined): string | null {
	if (!href?.startsWith(FILE_HREF)) return null;
	try {
		return decodeURIComponent(href.slice(FILE_HREF.length));
	} catch {
		return null;
	}
}
