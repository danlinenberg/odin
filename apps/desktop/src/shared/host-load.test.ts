import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { hostLoadCommand, parseHostLoad } from "./host-load";

const HOST_LOAD_COMMAND = hostLoadCommand(false, '"$HOME"/repos');

test("parseHostLoad reads memory, load and cores, and refuses partial output", () => {
	const out = [
		"MemTotal:       32761904 kB",
		"MemFree:          512000 kB",
		"MemAvailable:    3250000 kB",
		"SwapTotal:             0 kB",
		"9.21 7.80 6.02 12/845 99121",
		"8",
	].join("\n");
	expect(parseHostLoad(out)).toEqual({
		memAvailableMb: 3174,
		memTotalMb: 31994,
		load1: 9.21,
		cores: 8,
	});
	expect(parseHostLoad(out.split("\n").slice(0, 4).join("\n"))).toBeNull();
	expect(parseHostLoad("")).toBeNull();
});

test("parseHostLoad counts a capped user slice's headroom as the free memory", () => {
	const out = (max: string) =>
		[
			"MemTotal:       32761904 kB",
			"MemAvailable:    3250000 kB",
			"9.21 7.80 6.02 12/845 99121",
			"UserSliceCurrent: 28719439872",
			`UserSliceMax: ${max}`,
			"8",
		].join("\n");
	expect(parseHostLoad(out("28719448064"))?.memAvailableMb).toBe(0);
	expect(parseHostLoad(out("max"))?.memAvailableMb).toBe(3174);
	expect(parseHostLoad(out(""))?.memAvailableMb).toBe(3174);
});

test("parseHostLoad doesn't count the slice's file cache as used: the kernel drops it", () => {
	const out = [
		"MemTotal:       32243000 kB",
		"MemAvailable:   24400000 kB",
		"0.20 0.30 0.30 1/400 1",
		"UserSliceCurrent: 21460000000",
		"UserSliceMax: 28719448064",
		"UserSliceCache: 14570000000",
		"8",
	].join("\n");
	expect(parseHostLoad(out)?.memAvailableMb).toBe(20818);
});

test("hostLoadCommand counts reclaimable slab as cache, and shared memory as used", () => {
	const awk = HOST_LOAD_COMMAND.match(/UserSliceCache: \$\(awk '([^']+)'/)?.[1];
	const cache = (stat: string) =>
		Bun.spawnSync(["awk", awk ?? ""], { stdin: Buffer.from(stat) })
			.stdout.toString()
			.trim();
	expect(
		cache(
			"anon 22000000000\nfile 4500000000\nshmem 100000000\nslab_reclaimable 2600000000\n",
		),
	).toBe("7000000000");
	expect(cache("")).toBe("");
});

test("parseHostLoad reads the free disk, and does without it", () => {
	const out = (disk: string) =>
		[
			"MemTotal:       32761904 kB",
			"MemAvailable:    3250000 kB",
			"9.21 7.80 6.02 12/845 99121",
			`DiskFree: ${disk}`,
			"8",
		].join("\n");
	expect(parseHostLoad(out("67.4"))?.diskFreeGb).toBe(67.4);
	expect(parseHostLoad(out(""))).not.toHaveProperty("diskFreeGb");
	expect(parseHostLoad(out(""))?.cores).toBe(8);
});

test("only a machine reached over SSH pays for the CPU sample", () => {
	expect(HOST_LOAD_COMMAND).not.toContain("sleep 1");
	expect(hostLoadCommand(true, "/r")).toBe(
		`${hostLoadCommand(true, "/r").split("; cat ")[0]}; ${hostLoadCommand(false, "/r")}`,
	);
	expect(hostLoadCommand(true, "/r")).toContain("sleep 1");
});

test("free disk is the repos folder's volume, or home's when that is nearly full or the folder is missing", () => {
	const gb = 1048576;
	const free = (home: number, repos?: number) => {
		const row = (kb: number) => `/dev/x 1 1 ${kb} 1% /`;
		const df = ["header", row(home * gb), repos && row(repos * gb)]
			.filter(Boolean)
			.join("\\n");
		const command = hostLoadCommand(false, "'/mnt/a b'").match(
			/echo DiskFree: .*?(?=; nproc)/,
		)?.[0];
		return execFileSync("bash", [
			"-c",
			`df() { [ "$3" = "/mnt/a b" ] && printf %b '${df}'; }; ${command}`,
		])
			.toString()
			.trim();
	};
	expect(free(34, 2500)).toBe("DiskFree: 2500.0");
	expect(free(34, 12)).toBe("DiskFree: 12.0");
	expect(free(3, 2500)).toBe("DiskFree: 3.0");
	expect(free(34)).toBe("DiskFree: 34.0");
});
