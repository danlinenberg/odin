import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { updateOdinConfig } from "../../lib/trpc/routers/odin-config";
import { githubImage } from "./github-image";

process.env.ODIN_CONFIG_PATH = join(
	mkdtempSync(join(tmpdir(), "github-image-")),
	"odin.json",
);

const ASSET = "https://github.com/user-attachments/assets/1a2b-3c";
const SIGNED =
	"https://private-user-images.githubusercontent.com/1/2-1a2b-3c.png?jwt=x&amp;y=1";

test("a private repo's image is fetched through GitHub's signed link", async () => {
	updateOdinConfig({ githubToken: "gho_main", githubLogin: undefined });
	const calls: string[] = [];
	const fetchFn = (async (url: string, init?: RequestInit) => {
		calls.push(`${init?.method ?? "GET"} ${url} ${init?.body ?? ""}`);
		if (url.includes("/user/repos"))
			return Response.json([{ full_name: "acme/app" }]);
		if (url.endsWith("/markdown"))
			return new Response(`<p><img src="${SIGNED}"></p>`);
		if (url.startsWith("https://private-user-images."))
			return new Response("png", { headers: { "content-type": "image/png" } });
		return new Response("Not Found", { status: 404 });
	}) as typeof fetch;

	const res = await githubImage(ASSET, fetchFn);

	expect(res?.headers.get("content-type")).toBe("image/png");
	expect(calls[1]).toContain('"context":"acme/app"');
	expect(calls[2]).toBe(
		"GET https://private-user-images.githubusercontent.com/1/2-1a2b-3c.png?jwt=x&y=1 ",
	);
});

test("anything but a user-attachments link is never fetched", async () => {
	let called = false;
	const fetchFn = (async () => {
		called = true;
		return new Response("");
	}) as unknown as typeof fetch;
	expect(await githubImage("https://evil.example.com/a.png", fetchFn)).toBe(
		null,
	);
	expect(called).toBe(false);
});
