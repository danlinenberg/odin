import { githubAccountTokens, githubCliToken } from "./github-token";

/** An image pasted into a GitHub comment, as an agent links it in its reply. */
export const GITHUB_ASSET =
	/^https:\/\/github\.com\/user-attachments\/assets\/[\w-]+$/;

const API = "https://api.github.com";

/** One private repo each token can see, to render markdown in. */
const privateRepoByToken = new Map<string, string | null>();

async function privateRepo(
	token: string,
	fetchFn: typeof fetch,
): Promise<string | null> {
	if (privateRepoByToken.has(token))
		return privateRepoByToken.get(token) ?? null;
	const res = await fetchFn(`${API}/user/repos?visibility=private&per_page=1`, {
		headers: { Authorization: `Bearer ${token}` },
	});
	const repo = res.ok
		? (((await res.json()) as { full_name?: string }[])[0]?.full_name ?? null)
		: null;
	if (res.ok) privateRepoByToken.set(token, repo);
	return repo;
}

/**
 * The image behind a github.com/user-attachments link. A private repo's image
 * answers 404 to anyone not signed in to github.com, token or not; GitHub only
 * hands out a short-lived signed link when it renders markdown in a private
 * repo's context. Any private repo will do: the link is signed for the token's
 * user, who must be able to see the repo the image was posted in. Each
 * connected account is tried, then the `gh` CLI's, then the bare link (a public
 * repo's image needs no sign-in).
 */
export async function githubImage(
	url: string,
	fetchFn: typeof fetch = fetch,
): Promise<Response | null> {
	if (!GITHUB_ASSET.test(url)) return null;
	const tokens = (await githubAccountTokens()).map((a) => a.token);
	const cli = await githubCliToken();
	if (cli) tokens.push(cli);
	for (const token of new Set(tokens)) {
		const context = await privateRepo(token, fetchFn).catch(() => null);
		if (!context) continue;
		const rendered = await fetchFn(`${API}/markdown`, {
			method: "POST",
			headers: { Authorization: `Bearer ${token}` },
			body: JSON.stringify({ text: `![](${url})`, mode: "gfm", context }),
		}).catch(() => null);
		const src = rendered?.ok
			? /src="(https:\/\/private-user-images\.githubusercontent\.com\/[^"]+)"/.exec(
					await rendered.text(),
				)?.[1]
			: undefined;
		if (!src) continue;
		const image = await fetchFn(src.replaceAll("&amp;", "&")).catch(() => null);
		if (image?.headers.get("content-type")?.startsWith("image/")) return image;
	}
	const open = await fetchFn(url).catch(() => null);
	return open?.headers.get("content-type")?.startsWith("image/") ? open : null;
}
