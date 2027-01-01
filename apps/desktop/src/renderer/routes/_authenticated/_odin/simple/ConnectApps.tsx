import { cn } from "@odin/ui/utils";
import { useState } from "react";
import { LuCheck, LuLoaderCircle } from "react-icons/lu";
import {
	ConnectProvider,
	PROVIDER_NAME,
	type Provider,
} from "renderer/components/ConnectProvider/ConnectProvider";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { FEED_TABS } from "../components/feed-counts";
import { BUTTON } from "../components/pill";
import { Btn } from "./ui";
import type { SimpleRow } from "./use-simple-rows";

// Google is one app here, Gmail: it fills Drive too, and Calendar stays in
// Settings > Connections.
const APPS = FEED_TABS.flatMap((tab) =>
	"provider" in tab &&
	!("onlyConnected" in tab) &&
	tab.to !== "/drive" &&
	tab.to !== "/calendar"
		? [{ provider: tab.provider, to: tab.to, Icon: tab.Icon }]
		: [],
);

/** The apps tasks come from, each signed in to right here. */
export function ConnectApps({
	rows,
	loading,
	onPick,
	onDone,
}: {
	rows: SimpleRow[];
	/** Names of the apps whose first tasks are on their way. */
	loading: string[];
	/** A sign-in opened: keep this on screen when the first tasks arrive. */
	onPick: () => void;
	/** Set once there are tasks to go to. */
	onDone?: () => void;
}) {
	const [picked, setPicked] = useState<Provider | null>(null);
	const status = electronTrpc.connections.status.useQuery(undefined, {
		refetchOnWindowFocus: false,
	});
	return (
		<div className="h-full overflow-y-auto">
			<div className="mx-auto grid w-full max-w-[520px] gap-4 px-6 py-10">
				<p className="text-center text-[12px] text-muted-foreground">
					Tasks from your apps show here too. Pick an app to connect it.
				</p>
				<div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
					{APPS.map(({ provider, to, Icon }) => {
						const name = PROVIDER_NAME[provider];
						const row = status.data?.find((s) => s.provider === provider);
						const isConnected = !!row?.configured && !row.error;
						// Ones with no date go under Later, out of sight: say how many came.
						const count = rows.filter((r) => r.item?.to === to).length;
						const isLoading = loading.includes(name);
						const isOpen = picked === provider;
						return (
							<button
								key={provider}
								type="button"
								aria-label={
									isConnected
										? `${name} connected, ${count} ${count === 1 ? "task" : "tasks"}`
										: `${row?.configured ? "Reconnect" : "Connect"} ${name}`
								}
								aria-expanded={isConnected ? undefined : isOpen}
								disabled={isConnected}
								title={row?.error ?? row?.identity ?? undefined}
								onClick={() => {
									setPicked(isOpen ? null : provider);
									onPick();
								}}
								className={cn(
									"flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-[13px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
									isOpen ? BUTTON.selected : BUTTON.secondary,
								)}
							>
								<Icon className="size-4 shrink-0" aria-hidden />
								{name}
								{isLoading ? (
									<LuLoaderCircle
										className="ml-auto size-3.5 animate-spin text-working-ink"
										aria-hidden
									/>
								) : isConnected ? (
									<span className="ml-auto flex items-center gap-1.5 text-[11px] text-success-ink tabular-nums">
										{count > 0 && count}
										<LuCheck className="size-3.5" aria-hidden />
									</span>
								) : (
									row?.error && (
										<span className="ml-auto text-[11px] text-danger-ink">
											Reconnect
										</span>
									)
								)}
							</button>
						);
					})}
				</div>
				<output className="text-center text-[12px] text-working-ink empty:hidden">
					{loading.length > 0 && (
						<span className="animate-pulse">
							Bringing in your tasks from{" "}
							{new Intl.ListFormat("en").format(loading)}…
						</span>
					)}
				</output>
				{picked && (
					<section
						aria-label={`Connect ${PROVIDER_NAME[picked]}`}
						className="rounded-lg border border-border bg-card p-4"
					>
						<ConnectProvider
							key={picked}
							provider={picked}
							onConnected={() => setPicked(null)}
						/>
					</section>
				)}
				{onDone && (
					<Btn look="primary" className="justify-self-center" onClick={onDone}>
						Go to your tasks
					</Btn>
				)}
			</div>
		</div>
	);
}
