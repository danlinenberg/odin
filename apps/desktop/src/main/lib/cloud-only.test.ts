import { expect, test } from "bun:test";
import { inCloudOnlyTeam } from "./cloud-only";

const alex = { login: "Alex", token: "t" };
const github =
	(teams: string[] | number, org: number) => async (path: string) => {
		if (path.startsWith("user/memberships"))
			return new Response("{}", { status: org });
		if (typeof teams === "number") return new Response("{}", { status: teams });
		return Response.json(
			teams.map((team) => {
				const [login, slug] = team.split("/");
				return { slug, organization: { login } };
			}),
		);
	};

test.each<[string, string, string[] | number, number, string]>([
	["in the team", "acme/product", ["Acme/product"], 200, "yes"],
	["in another team", "acme/product", ["acme/core"], 200, "no"],
	["outside the organization", "acme/product", [], 404, "no"],
	["left out by name", "acme/product, -alex", ["acme/product"], 200, "no"],
	["the organization blocks the app", "acme/product", [], 403, "unknown"],
	["GitHub is down", "acme/product", 502, 200, "unknown"],
	["no team named", "", ["acme/product"], 200, "no"],
])("%s", async (_name, rule, teams, org, answer) => {
	expect(await inCloudOnlyTeam(alex, rule, github(teams, org))).toBe(
		answer as never,
	);
});
