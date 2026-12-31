import {
	artifactLinks,
	type BriefMessage,
	emailLink,
	jiraIssue,
	launchPullRequest,
	linkContext,
	linkLabel,
	notionPage,
	pullRequests,
	slackThread,
} from "../board/brief";

export interface TaskLink {
	url: string;
	label: string;
}

/**
 * The links worth having beside a task: the ones you added, then the pull
 * requests, pages, ticket, thread and email its session is about - the ones the
 * Brief on the board lists. `skip` holds what you hid and what the task itself
 * already opens.
 */
export function taskLinks({
	messages,
	launch,
	added,
	names = {},
	skip,
}: {
	messages: BriefMessage[];
	launch?: string | null;
	added: (string | { url: string; name?: string })[];
	names?: Record<string, string>;
	skip: (string | null | undefined)[];
}): TaskLink[] {
	const labels = new Map<string, string | undefined>();
	for (const link of added)
		if (typeof link === "string") labels.set(link, undefined);
		else labels.set(link.url, link.name);
	for (const url of [
		launchPullRequest(launch)?.url,
		...pullRequests(messages).map((pr) => pr.url),
		...artifactLinks(messages),
		notionPage(messages)?.url,
		jiraIssue(messages)?.url,
		slackThread(messages),
		emailLink(launch, messages),
	])
		if (url && !labels.has(url)) labels.set(url, undefined);
	return [...labels]
		.filter(([url]) => !skip.includes(url))
		.map(([url, name]) => ({
			url,
			label:
				names[url] ??
				name ??
				linkContext(messages, url)?.title ??
				linkLabel(url),
		}));
}
