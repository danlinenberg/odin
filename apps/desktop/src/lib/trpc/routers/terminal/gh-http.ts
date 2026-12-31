/**
 * Odin fork: the `gh` reads the board polls, answered over HTTPS from this
 * process. Every PR on the board is read about once a minute, and each read was
 * a `gh` process plus the keychain helper it starts. An endpoint scanner checks
 * every new process, so a board with many sessions kept such a Mac busy.
 */

/** The `gh pr view --json` fields a PR's status is made of. */
export const PR_STATE_FIELDS =
	"state,isDraft,reviewDecision,latestReviews,statusCheckRollup,mergeable,mergeStateStatus,baseRefName,author,title,body,headRefOid,baseRefOid,headRefName,createdAt,mergedAt";

const PR_STATE_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
	repository(owner: $owner, name: $name) { pullRequest(number: $number) {
		state isDraft reviewDecision mergeable mergeStateStatus baseRefName title body headRefOid baseRefOid headRefName createdAt mergedAt
		author { __typename login }
		latestReviews(first: 100) { nodes { state author { login } } }
		commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) {
			pageInfo { hasNextPage }
			nodes {
				... on CheckRun { name status conclusion startedAt completedAt checkSuite { workflowRun { workflow { name } } } }
				... on StatusContext { context state startedAt: createdAt }
			}
		} } } } }
	} }
}`;

const PR_PARTS = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)$/;
const TIMEOUT_MS = 20_000;

interface GraphqlPr {
	author: { __typename: string; login: string } | null;
	latestReviews: { nodes: unknown[] } | null;
	commits: {
		nodes: {
			commit: {
				statusCheckRollup: {
					contexts: {
						pageInfo: { hasNextPage: boolean };
						nodes: {
							checkSuite?: {
								workflowRun: { workflow: { name: string } } | null;
							} | null;
						}[];
					};
				} | null;
			};
		}[];
	};
}

/** The GraphQL answer in the shape `gh pr view --json` prints; null when it has more checks than one page. */
function asGhPrints(pr: GraphqlPr): string | null {
	const { author, latestReviews, commits, ...rest } = pr;
	const contexts = commits.nodes[0]?.commit.statusCheckRollup?.contexts;
	if (contexts?.pageInfo.hasNextPage) return null;
	return JSON.stringify({
		...rest,
		author: author && {
			login: author.__typename === "Bot" ? `app/${author.login}` : author.login,
		},
		latestReviews: latestReviews?.nodes ?? [],
		statusCheckRollup: (contexts?.nodes ?? []).map(
			({ checkSuite, ...check }) => ({
				...check,
				workflowName: checkSuite?.workflowRun?.workflow.name,
			}),
		),
	});
}

/**
 * What `gh <args>` would print, read with `token`. Null when only `gh` itself
 * can answer: a command that isn't one of the polled reads, or a request that
 * never got a response (gh honors proxies and certificates fetch may not).
 * Throws what GitHub said when it refused, as a failing `gh` does.
 */
export async function ghOverHttp(
	args: string[],
	token: () => Promise<string | null>,
	fetchFn: typeof fetch = fetch,
): Promise<{ stdout: string } | null> {
	const [command, target, flag, value] = args;
	const pr =
		command === "pr" &&
		target === "view" &&
		value === "--json" &&
		args[4] === PR_STATE_FIELDS
			? PR_PARTS.exec(flag)
			: null;
	const graphql = pr
		? {
				query: PR_STATE_QUERY,
				variables: { owner: pr[1], name: pr[2], number: Number(pr[3]) },
			}
		: command === "api" &&
				target === "graphql" &&
				args.length === 4 &&
				flag === "-f" &&
				value.startsWith("query=")
			? { query: value.slice("query=".length) }
			: null;
	const rest =
		command === "api" && args.length === 2 && target.startsWith("repos/");
	if (!graphql && !rest) return null;
	const bearer = await token();
	if (!bearer) return null;

	let response: Response;
	let text: string;
	try {
		response = await fetchFn(
			`https://api.github.com/${graphql ? "graphql" : target}`,
			{
				method: graphql ? "POST" : "GET",
				headers: {
					Authorization: `Bearer ${bearer}`,
					Accept: "application/vnd.github+json",
				},
				body: graphql ? JSON.stringify(graphql) : undefined,
				signal: AbortSignal.timeout(TIMEOUT_MS),
			},
		);
		text = await response.text();
	} catch {
		return null;
	}
	if (!response.ok)
		throw new Error(`HTTP ${response.status}: ${text.slice(0, 200)}`);
	if (!graphql) return { stdout: text };
	const { data, errors } = JSON.parse(text) as {
		data?: { repository?: { pullRequest?: GraphqlPr | null } | null };
		errors?: { message: string }[];
	};
	if (errors?.length)
		throw new Error(`GraphQL: ${errors.map((e) => e.message).join(", ")}`);
	if (!pr) return { stdout: text };
	const found = data?.repository?.pullRequest;
	if (!found) throw new Error("GraphQL: Could not resolve to a PullRequest");
	const stdout = asGhPrints(found);
	return stdout === null ? null : { stdout };
}
