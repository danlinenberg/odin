import { Switch } from "@odin/ui/switch";
import { useEffect, useId } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";

/**
 * This computer or the remote hosts, for one session: "Remote" starts it on
 * the cluster host with the most free memory (remoteHost.hostFor). What it shows is what
 * the launch gets: untouched, it reports the host switch as the pick, so the
 * session runs where the menu said, not where the repo or connector rules
 * would send it. Nothing shows while no remote host is set up. A "Remote"
 * switch, like Start now beside it: off is this computer.
 */
export function WherePicker({
	value,
	onChange,
}: {
	value: boolean | undefined;
	onChange: (onHost: boolean) => void;
}) {
	const { data } = electronTrpc.remoteHost.get.useQuery();
	const host = data?.host;
	const shown = (value ?? host?.on) === true;
	const id = useId();
	useEffect(() => {
		if (host && value === undefined) onChange(shown);
	}, [host, value, shown, onChange]);
	if (!host) return null;
	return (
		<label
			htmlFor={id}
			title={`Where the session runs - this computer, or the remote host with the most free memory (${[host, ...(data?.cluster ?? [])].map((each) => each.name || each.instanceId).join(", ")})`}
			className="flex shrink-0 cursor-pointer select-none items-center gap-2 whitespace-nowrap text-[11px] font-semibold text-soft-foreground"
		>
			<Switch id={id} checked={shown} onCheckedChange={onChange} />
			Remote
		</label>
	);
}
