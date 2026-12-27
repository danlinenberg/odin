/** The items whose text has every typed word, in the pool's order, at most `limit`. */
export function findLibraryItems<T>(
	pool: T[],
	query: string,
	textOf: (item: T) => string,
	limit = 8,
): T[] {
	const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
	if (!words.length) return [];
	return pool
		.filter((item) => {
			const text = textOf(item).toLowerCase();
			return words.every((word) => text.includes(word));
		})
		.slice(0, limit);
}

/**
 * A row that says nothing of what it is, so Library hides it on its own: an
 * artifact no one named ("Artifact"), or a link whose only name is its site
 * because nothing named it and its page had no title Odin could read.
 * A link you added yourself is never junk.
 */
export function isJunk(item: {
	source: string;
	title: string;
	url?: string;
	remove?: unknown;
}): boolean {
	if (item.remove) return false;
	const title = item.title.trim();
	if (item.source === "artifact") return !title || title === "Artifact";
	if (item.source !== "link" || !item.url) return false;
	try {
		const host = new URL(item.url).hostname.replace(/^www\./, "");
		return !title || title === item.url || title.replace(/^www\./, "") === host;
	} catch {
		return false;
	}
}

/** The artifact a link opens, without the key (?sk=) or place (#page-2) a shared link adds. */
export function artifactId(url: string): string | undefined {
	return /^https:\/\/claude\.ai\/(?:code\/)?artifact\/([\w-]+)/.exec(url)?.[1];
}
