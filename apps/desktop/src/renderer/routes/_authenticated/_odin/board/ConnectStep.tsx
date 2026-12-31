import { cn } from "@odin/ui/utils";
import { type ReactNode, useEffect, useState } from "react";
import { FaAws, FaGithub, FaSlack } from "react-icons/fa";
import { LuUsers } from "react-icons/lu";
import { ConnectProvider } from "renderer/components/ConnectProvider/ConnectProvider";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { StatusDot } from "../../settings/components/SettingsPage";
import { FirstAwsSignIn } from "../../settings/remote/components/FirstAwsSignIn";
import { RemoteHostSection } from "../../settings/remote/components/RemoteHostSection";
import { useAwsConnect } from "../../settings/remote/components/useAwsConnect";
import { TeamRows } from "../agent-talk/AgentTalkSettings";
import { BUTTON } from "../components/pill";

type RowId = "slack" | "github" | "remote" | "team";

/** A new profile's first screen: what Odin works with, before its first task. */
export function ConnectStep({ onDone }: { onDone: () => void }) {
	const [openRow, setOpenRow] = useState<RowId | null>(null);
	const accounts = electronTrpc.connections.status.useQuery(undefined, {
		refetchOnWindowFocus: false,
	});
	const remote = electronTrpc.remoteHost.get.useQuery(undefined, {
		refetchInterval: 5_000,
	});
	const hostStep = electronTrpc.remoteHost.awsHostStep.useQuery(undefined, {
		refetchInterval: 2_000,
	});
	const rule = electronTrpc.remoteHost.cloudOnly.useQuery(undefined, {
		refetchInterval: 2_000,
	});
	const aws = useAwsConnect();
	const host = remote.data?.host;
	const needsGithub = !host && !!aws.state?.needsGithub;
	const connectsAtOnce =
		!!host || (!!aws.state && (!aws.state.isFirst || !!aws.state.startUrl));
	const [isRemoteNext, setRemoteNext] = useState(false);
	useEffect(() => {
		if (!isRemoteNext || needsGithub) return;
		setRemoteNext(false);
		if (connectsAtOnce) aws.connect.mutate(null);
		else setOpenRow("remote");
	}, [isRemoteNext, needsGithub, connectsAtOnce, aws.connect.mutate]);
	const [isRemoteDetailed, setRemoteDetailed] = useState(false);
	const asksAddress = !host && !isRemoteDetailed && !!aws.state?.isFirst;
	const team = electronTrpc.agentTalk.settings.useQuery(undefined, {
		refetchInterval: 30_000,
	});

	const hostName = host?.name || host?.instanceId;
	const teammates = team.data?.teammates ?? [];
	const accountOf = (provider: "slack" | "github") => {
		const row = accounts.data?.find((each) => each.provider === provider);
		return {
			loading: accounts.isLoading,
			configured: row?.configured ?? false,
			identity: row?.identity ?? null,
			error: row?.error ?? null,
		};
	};
	const slack = accountOf("slack");
	const github = accountOf("github");
	const connected = (provider: "slack" | "github") => (
		<ConnectProvider
			provider={provider}
			onConnected={() => {
				setOpenRow((open) => (open === provider ? null : open));
				void accounts.refetch();
			}}
		/>
	);
	const rows: {
		id: RowId;
		name: string;
		icon: ReactNode;
		why: string;
		status: Parameters<typeof StatusDot>[0];
		panel: ReactNode;
		/** Connects with this click alone; without it, the row opens. */
		connectNow?: () => void;
		isBusy?: boolean;
		error?: string | null;
	}[] = [
		{
			id: "slack",
			name: "Slack",
			icon: <FaSlack className="size-5" />,
			why: "React to a message and it becomes a task.",
			status: slack,
			panel: connected("slack"),
		},
		{
			id: "github",
			name: "GitHub",
			icon: <FaGithub className="size-5" />,
			why: "Your pull requests and reviews, and your code on the remote computer.",
			status: github,
			panel: connected("github"),
		},
		{
			id: "remote",
			name: "Remote computer (AWS)",
			icon: <FaAws className="size-5" />,
			why: needsGithub
				? isRemoteNext
					? "Connect GitHub above. Then AWS opens by itself."
					: "Sessions there work on your code, so Connect starts with GitHub."
				: "Sessions run there from the start, and go on with this computer closed.",
			status: {
				loading: remote.isLoading,
				configured: !!host?.on,
				identity: `New sessions run on ${hostName}`,
				error: null,
				halfway: aws.status ?? undefined,
			},
			connectNow: needsGithub
				? () => {
						setRemoteNext(true);
						setOpenRow("github");
					}
				: connectsAtOnce
					? () => aws.connect.mutate(null)
					: undefined,
			isBusy: !!aws.status,
			// The address form shows its own.
			error: asksAddress && openRow === "remote" ? null : aws.error,
			panel: !asksAddress ? (
				<RemoteHostSection />
			) : (
				<>
					<div className="rounded-xl border border-border bg-card/60">
						<FirstAwsSignIn />
					</div>
					<button
						type="button"
						onClick={() => setRemoteDetailed(true)}
						className="mt-2 text-[12px] text-muted-foreground underline underline-offset-2 hover:text-foreground"
					>
						Pick the computer yourself, or use one over SSH
					</button>
				</>
			),
		},
		{
			id: "team",
			name: "Teammates",
			icon: <LuUsers className="size-5" />,
			why: "Your sessions and theirs can ask each other. Everyone on the same remote computer is added by itself.",
			status: {
				loading: team.isLoading,
				configured: teammates.length > 0,
				identity: teammates.map(({ name }) => name).join(", "),
				error: null,
			},
			panel: (
				<div className="divide-y divide-border">
					<TeamRows />
				</div>
			),
		},
	];
	// The login alone counts too: a check that cannot reach GitHub locks nobody out.
	const hasGithub = github.configured || aws.state?.needsGithub === false;

	const missing = !hasGithub
		? "Connect GitHub to continue. Odin starts no session before that."
		: !rule.data || rule.data === "unknown"
			? "Reading your GitHub teams..."
			: rule.data === "yes" && !host?.on
				? "Connect the remote computer to continue. Your team's sessions run there."
				: null;

	return (
		<>
			<div className="grid gap-1.5">
				<h1 className="text-[26px] font-semibold leading-tight">
					Connect Odin to your work
				</h1>
				<p className="text-[13px] text-muted-foreground">
					Do this once. Everything here is also in Settings.
				</p>
			</div>
			<div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card/60">
				{rows.map((row) => {
					const { id, name, icon, why, status, panel, connectNow, error } = row;
					const isOpen = openRow === id;
					return (
						<section key={id} aria-label={name} className="px-4 py-3.5">
							<div className="flex items-center justify-between gap-4">
								<div className="flex min-w-0 items-start gap-3">
									<span className="flex size-8 shrink-0 items-center justify-center">
										{icon}
									</span>
									<div className="min-w-0">
										<div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
											<h2 className="text-sm font-medium">{name}</h2>
											<StatusDot {...status} />
										</div>
										<p className="mt-0.5 text-[12px] text-muted-foreground">
											{why}
										</p>
										{error && (
											<p className="mt-1 cursor-text select-text text-[12px] text-destructive">
												{error}{" "}
												{!isOpen && (
													<button
														type="button"
														onClick={() => setOpenRow(id)}
														className="underline underline-offset-2"
													>
														More options
													</button>
												)}
											</p>
										)}
									</div>
								</div>
								<button
									type="button"
									aria-expanded={isOpen}
									aria-label={`${isOpen ? "Close" : status.configured ? "Change" : "Connect"} ${name}`}
									disabled={row.isBusy && !isOpen}
									onClick={() => {
										setRemoteNext(false);
										if (connectNow && !isOpen && !status.configured)
											connectNow();
										else setOpenRow(isOpen ? null : id);
									}}
									className={cn(
										"h-8 shrink-0 rounded-[8px] px-3 text-[12px] font-semibold disabled:opacity-50",
										status.configured || isOpen
											? BUTTON.secondary
											: BUTTON.primary,
									)}
								>
									{isOpen ? "Close" : status.configured ? "Change" : "Connect"}
								</button>
							</div>
							{isOpen && <div className="mt-3">{panel}</div>}
						</section>
					);
				})}
			</div>
			{hostStep.data && (
				<output className="block text-[12px] text-muted-foreground">
					Odin is setting up the remote computer. This can take some minutes. A
					task you start before it ends runs on this computer.
				</output>
			)}
			<div className="flex items-center gap-3">
				<button
					type="button"
					disabled={!!missing}
					onClick={onDone}
					className={cn(
						"h-9 rounded-[9px] px-4 text-[13px] font-semibold disabled:opacity-50",
						BUTTON.primary,
					)}
				>
					Continue
				</button>
				{missing && (
					<span className="text-[12px] text-muted-foreground">{missing}</span>
				)}
			</div>
		</>
	);
}
