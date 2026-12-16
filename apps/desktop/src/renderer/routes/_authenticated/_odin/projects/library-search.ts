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
