import { linkKind } from "../board/brief";

const URL_IN_TEXT = /https?:\/\/[^\s)>|]+/g;

/**
 * A Read later row as Library shows it. A Slack message that shares an
 * artifact or a Notion page lists as that artifact or page and opens it; any
 * other row opens where it came from. Links written out in the title are
 * dropped from it, so the title reads as words.
 */
export function readLaterLink(
	title: string,
	url: string | undefined,
): {
	kind: "artifact" | "notion" | "slack" | "link";
	title: string;
	url?: string;
} {
	const shared = (title.match(URL_IN_TEXT) ?? []).find((link) => {
		const kind = linkKind(link);
		return kind === "artifact" || kind === "notion";
	});
	const target = shared ?? url;
	const kind = target ? linkKind(target) : "other";
	const clean =
		title
			.replace(/\s*\(https?:\/\/[^)]*\)/g, "")
			.replace(URL_IN_TEXT, "")
			.replace(/\s+/g, " ")
			.trim() || title;
	return {
		kind:
			kind === "artifact" || kind === "notion" || kind === "slack"
				? kind
				: "link",
		title: clean,
		url: target,
	};
}
