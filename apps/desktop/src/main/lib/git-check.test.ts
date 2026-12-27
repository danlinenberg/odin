import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitState, inGitRepo } from "./git-check";

const root = mkdtempSync(join(tmpdir(), "git-check-"));
mkdirSync(join(root, "bin"));
writeFileSync(join(root, "bin", "git"), "", { mode: 0o755 });
const bin = join(root, "bin");

test("no git on PATH is missing, one that runs is ready", async () => {
	const ran = async () => ({ stdout: "" });
	expect(await gitState(join(root, "nothing"), "linux", ran)).toBe("missing");
	expect(await gitState(bin, "linux", ran)).toBe("ready");
});

test("Apple's stub is missing, a git that gave no answer is unknown", async () => {
	const fails = (message: string) => () => Promise.reject(new Error(message));
	expect(
		await gitState(
			bin,
			"darwin",
			fails(
				"xcode-select: note: No developer tools were found, requesting install.",
			),
		),
	).toBe("missing");
	expect(await gitState(bin, "darwin", fails("timed out"))).toBe("unknown");
});

// /usr/bin/git exists on the Mac and Linux machines that run this.
test.skipIf(process.platform === "win32")(
	"on a Mac, /usr/bin/git is never run",
	async () => {
		const ran: string[] = [];
		const asked = (answer: () => Promise<{ stdout: string }>) =>
			gitState("/usr/bin", "darwin", (cmd) => {
				ran.push(cmd);
				return answer();
			});
		const tools = join(root, "tools");
		mkdirSync(join(tools, "usr", "bin"), { recursive: true });
		writeFileSync(join(tools, "usr", "bin", "git"), "");
		expect(await asked(async () => ({ stdout: `${tools}\n` }))).toBe("ready");
		expect(await asked(async () => ({ stdout: "/gone\n" }))).toBe("missing");
		expect(await asked(() => Promise.reject({ code: 2 }))).toBe("missing");
		expect(await asked(() => Promise.reject({ killed: true }))).toBe("unknown");
		expect(new Set(ran)).toEqual(new Set(["/usr/bin/xcode-select"]));
	},
);

test("a checkout is found from a folder inside it", () => {
	const repo = join(root, "app");
	mkdirSync(join(repo, "src"), { recursive: true });
	expect(inGitRepo(join(repo, "src"))).toBe(false);
	mkdirSync(join(repo, ".git"));
	expect(inGitRepo(join(repo, "src"))).toBe(true);
});
