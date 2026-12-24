/** A remote host's memory and CPU at one moment, as `cat /proc/meminfo /proc/loadavg; nproc` reports them. */
export interface HostLoad {
	memAvailableMb: number;
	memTotalMb: number;
	load1: number;
	cores: number;
	/** Free space where the host keeps its clones, in GB; the home volume's when that is nearly full. Unset when df fails. */
	diskFreeGb?: number;
	/** How much of the host's CPU was busy over a second, 0-100. Unset when /proc/stat is unreadable. */
	cpuPercent?: number;
}

export interface HostLoadReading extends HostLoad {
	instanceId: string;
	/** When it was read, ms since epoch. */
	at: number;
}

/**
 * A command whose output `parseHostLoad` reads. The user slice's cgroup
 * figures come too: a host can cap it below its RAM, and a slice at its cap
 * freezes every session while /proc/meminfo still shows gigabytes free.
 * The slice's current figure counts its file cache too, which the kernel
 * drops before it gets near the cap; UserSliceCache is that part (file pages
 * less shared memory, which can't be dropped, plus the kernel's reclaimable
 * slab: file names and inodes, gigabytes on a host full of worktrees).
 * DiskFree is the free GB on the volume of the repos folder, where worktrees
 * pile up: an office server can keep it on another disk than home. Under 5 GB
 * free at home counts instead (transcripts and caches go there), and so does
 * home while the folder doesn't exist yet. `reposDir` is a shell word.
 */
const loadCommand = (reposDir: string) =>
	'cat /proc/meminfo /proc/loadavg; echo UserSliceCurrent: $(cat /sys/fs/cgroup/user.slice/memory.current 2>/dev/null); echo UserSliceMax: $(cat /sys/fs/cgroup/user.slice/memory.max 2>/dev/null); echo UserSliceCache: $(awk \'$1=="file"{f=$2} $1=="shmem"{s=$2} $1=="slab_reclaimable"{r=$2} END{if(f!="")printf "%.0f", f-s+r}\' /sys/fs/cgroup/user.slice/memory.stat 2>/dev/null); echo DiskFree: $(df -Pk ~ ' +
	reposDir +
	' 2>/dev/null | awk \'NR==2{f=$4} NR==3&&f>=5242880{f=$4} END{if(f!="")printf "%.1f", f/1048576}\'); nproc';

/**
 * Two reads of /proc/stat a second apart, for `parseHostLoad`'s `cpuPercent`.
 * Only a machine reached over SSH is held by it, so only its reading pays the
 * second.
 */
const CPU_SAMPLE =
	"echo CpuA: $(head -1 /proc/stat); sleep 1; echo CpuB: $(head -1 /proc/stat)";

/** The command whose output `parseHostLoad` reads, for a host reached over SSH or through AWS. */
export const hostLoadCommand = (overSsh: boolean, reposDir: string): string =>
	overSsh ? `${CPU_SAMPLE}; ${loadCommand(reposDir)}` : loadCommand(reposDir);

/** The numbers in `hostLoadCommand`'s output, or null when any is missing. */
export function parseHostLoad(text: string): HostLoad | null {
	const kb = (field: string) =>
		Number(text.match(new RegExp(`^${field}:\\s+(\\d+)`, "m"))?.[1]);
	// /proc/loadavg: "0.52 0.58 0.59 1/389 12345"; nproc: a bare number on the last line.
	const load1 = Number(text.match(/^(\d+\.\d+) \d+\.\d+ \d+\.\d+ /m)?.[1]);
	const cores = Number(text.trim().split("\n").pop());
	// Bytes, unlike meminfo's kB. "max" (no cap) or a missing file reads NaN.
	const slice = (field: string) =>
		Number(text.match(new RegExp(`^UserSlice${field}: (\\d+)$`, "m"))?.[1]);
	const sliceUsed = slice("Current") - (slice("Cache") || 0);
	const sliceFreeKb = (slice("Max") - sliceUsed) / 1024;
	const load = {
		memAvailableMb: Math.round(
			Math.min(
				kb("MemAvailable"),
				Number.isFinite(sliceFreeKb) ? Math.max(0, sliceFreeKb) : Infinity,
			) / 1024,
		),
		memTotalMb: Math.round(kb("MemTotal") / 1024),
		load1,
		cores,
	};
	if (!Object.values(load).every(Number.isFinite) || load.memTotalMb <= 0)
		return null;
	const diskFreeGb = Number(text.match(/^DiskFree: (\d+(?:\.\d+)?)$/m)?.[1]);
	const withDisk = Number.isFinite(diskFreeGb) ? { ...load, diskFreeGb } : load;
	const cpuPercent = cpuBusyPercent(text);
	return cpuPercent === null ? withDisk : { ...withDisk, cpuPercent };
}

/** The CPU's busy share between the two `cpu ` lines of /proc/stat in the text, or null. */
function cpuBusyPercent(text: string): number | null {
	const ticks = (tag: string) =>
		text
			.match(new RegExp(`^${tag}: cpu +([\\d ]+)$`, "m"))?.[1]
			.trim()
			.split(/\s+/)
			.map(Number);
	const a = ticks("CpuA");
	const b = ticks("CpuB");
	if (!a || !b || a.length < 5 || b.length < 5) return null;
	const total =
		b.reduce((sum, v) => sum + v, 0) - a.reduce((sum, v) => sum + v, 0);
	// Idle and iowait are the 4th and 5th fields: waiting on disk is not CPU work.
	const idle = b[3] + b[4] - a[3] - a[4];
	if (!(total > 0)) return null;
	return Math.round((100 * (total - idle)) / total);
}

/** Free memory below which a host's sessions stall: typing and output stop. */
export const HOST_FROZEN_FREE_MB = 512;
