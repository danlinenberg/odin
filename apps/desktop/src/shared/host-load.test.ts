import { expect, test } from "bun:test";
import { HOST_LOAD_COMMAND, hostLoadCommand, parseHostLoad } from "./host-load";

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

test("HOST_LOAD_COMMAND counts reclaimable slab as cache, and shared memory as used", () => {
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

test("parseHostLoad reads the home volume's free disk, and does without it", () => {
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
	expect(hostLoadCommand(false)).toBe(HOST_LOAD_COMMAND);
	expect(hostLoadCommand(true)).toContain("sleep 1");
	expect(hostLoadCommand(true).endsWith("nproc")).toBe(true);
});
