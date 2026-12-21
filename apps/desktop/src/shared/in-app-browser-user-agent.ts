/**
 * Plain Chrome's user agent, for every page of the in-app browser. Google turns
 * away sign-ins from browsers it can tell are embedded (Slack's and Jira's SSO
 * go through it), and ends a session whose cookies come back from a second,
 * different browser - so the panel, its sign-in popups and the agents' hidden
 * pages, which share one cookie store, must all send the same one.
 */
export function plainChromeUserAgent(chromeVersion: string): string {
	const major = chromeVersion.split(".")[0];
	return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}
