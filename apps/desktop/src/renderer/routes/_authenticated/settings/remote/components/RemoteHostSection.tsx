import { Button } from "@odin/ui/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@odin/ui/collapsible";
import { Input } from "@odin/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@odin/ui/select";
import { toast } from "@odin/ui/sonner";
import { Switch } from "@odin/ui/switch";
import { Textarea } from "@odin/ui/textarea";
import { cn } from "@odin/ui/utils";
import { useEffect, useRef, useState } from "react";
import {
	LuChevronDown,
	LuCircleCheck,
	LuCircleMinus,
	LuCircleX,
	LuCopy,
	LuLoaderCircle,
	LuTriangleAlert,
} from "react-icons/lu";
import {
	type ElectronRouterOutputs,
	electronTrpc,
} from "renderer/lib/electron-trpc";
import {
	awsSignInNeeded,
	hostPackagesProblem,
	hostPolicyArnProblem,
} from "shared/host-setup";
import { SettingRow, SettingsSection } from "../../components/SettingsPage";
import { FirstAwsSignIn } from "./FirstAwsSignIn";

const DEFAULT_REGION = "us-east-1";
// The connectors whose tokens expire: the host gets a sign-in of its own.
const OWN_SIGN_INS = ["jira", "notion"] as const;
type OwnSignIn = (typeof OWN_SIGN_INS)[number];
/** A sign-in of the host's own: Jira, Notion, or one of Claude Code's connectors by its key. */
type SignInFor = OwnSignIn | `mcp:${string}`;
const OWN_SIGN_IN_NAMES: Record<OwnSignIn, string> = {
	jira: "Jira",
	notion: "Notion",
};
const OWN_SIGN_IN_FLAG = {
	jira: "jiraHostSignIn",
	notion: "notionHostSignIn",
} as const;
/** What can be kept on the host (main/lib/remote-host/host-service HOST_CONNECTORS). */
const CONNECTORS = [
	["slack", "Slack"],
	["notion", "Notion"],
	["jira", "Jira"],
	["github", "GitHub"],
	["clickup", "ClickUp"],
] as const;
type HostConnectorId = (typeof CONNECTORS)[number][0];
/** Parts of ~/.claude the host can get (main/lib/remote-host/claude-sync). */
const SETUP_PARTS = [
	["instructions", "Instructions (CLAUDE.md)"],
	["skills", "Skills"],
	["commands", "Commands and agents"],
	["plugins", "Plugins"],
	["settings", "Settings and hooks"],
] as const;
type SetupPartId = (typeof SETUP_PARTS)[number][0];
/** An instance's last Use: what setup found, or why it failed. */
type UseState = { claude: string | null } | { error: string };
/** What a host under way is doing (the remote-host router's HostStep). */
const HOST_STEPS = {
	launching: "Launching...",
	checking: "Checking...",
	"giving-access": "Giving SSM access...",
	starting: "Starting...",
	waiting: "Waiting for the host...",
	"setting-up": "Setting up...",
} as const;

/**
 * Settings > Remote > Remote host: every instance tagged Odin = host in the
 * AWS profile and region, and Connect, which sets one up (SSM access, start,
 * what sessions need) and the rest join its cluster. Nobody picks a host:
 * each new session starts on the one with the most free memory, in tmux.
 * docs/remote-host.md says how to make a host.
 */
export function RemoteHostSection() {
	const utils = electronTrpc.useUtils();
	const { data: current } = electronTrpc.remoteHost.get.useQuery(undefined, {
		// A Claude setup sync runs in the main process and goes on when this
		// page is left; while one runs, watch for it to land. Otherwise look
		// every 30s: hosts join and leave the cluster in the main process too.
		refetchInterval: (query) =>
			query.state.data?.claudeSetupSync.parts ? 1000 : 30_000,
	});
	const refresh = () => utils.remoteHost.get.invalidate();
	// Turning the host on runs `claude setup-token` first when no token is saved.
	const onError = (error: { message: string }) => toast.error(error.message);
	// A new host gets everything: every connector and the whole Claude
	// setup, so its sessions work as they do here. Choose narrows it.
	const giveEverything = () => {
		setConnectorList(CONNECTORS.map(([id]) => id));
		syncSetup.mutate(SETUP_PARTS.map(([id]) => id));
		// And Claude Code's connectors each get a sign-in of the host's own.
		void utils.remoteHost.mcpConnectors.fetch().then(
			(list) => {
				for (const { key, hostSignIn } of list)
					if (!hostSignIn) queueOwnSignIn(`mcp:${key}`);
			},
			() => {},
		);
	};
	const use = electronTrpc.remoteHost.set.useMutation({
		onSuccess: ({ restored }) => {
			// A host Odin used before is back as it was: nothing to set up again.
			if (!restored) giveEverything();
			return refresh();
		},
		onError,
	});
	// A machine over SSH: looked at, set up, then one of the hosts.
	const [ssh, setSsh] = useState({ address: "", user: "", port: "" });
	// Asked for only when the machine refuses every key but takes a password;
	// held here until Connect sends it, then cleared.
	const [password, setPassword] = useState("");
	const [passwordFor, setPasswordFor] = useState<string | null>(null);
	const [sshOpenChosen, setSshOpen] = useState(false);
	const addSsh = electronTrpc.remoteHost.addSshHost.useMutation({
		onSettled: () => setPassword(""),
		onSuccess: (result) => {
			if ("needsPassword" in result && result.needsPassword)
				return setPasswordFor(result.needsPassword);
			setPasswordFor(null);
			toast.success(`${result.name} is connected.`);
			setSsh({ address: "", user: "", port: "" });
			if (!result.restored) giveEverything();
			void utils.remoteHost.health.invalidate();
			return refresh();
		},
	});
	const editSsh = (change: Partial<typeof ssh>) => {
		setSsh({ ...ssh, ...change });
		setPasswordFor(null);
		setPassword("");
	};
	const connectSsh = () =>
		addSsh.mutate({
			address: ssh.address.trim(),
			user: ssh.user.trim() || undefined,
			port: ssh.port ? Number(ssh.port) : undefined,
			password: (passwordFor && password) || undefined,
		});
	const setOn = electronTrpc.remoteHost.setOn.useMutation({
		onSuccess: (_data, on) => {
			// A host Odin connected to by itself has never been given its connectors.
			if (on && current?.host && !current.host.connectors) giveEverything();
			return refresh();
		},
		onError,
	});
	const setApiKeyFallback =
		electronTrpc.remoteHost.setApiKeyFallback.useMutation({
			onSuccess: refresh,
			onError,
		});
	const setCustomApiKey = electronTrpc.remoteHost.setCustomApiKey.useMutation({
		onSuccess: () => {
			setApiKeyDraft("");
			return refresh();
		},
		onError,
	});
	const [apiKeyDraft, setApiKeyDraft] = useState("");
	const setUpUser = electronTrpc.remoteHost.setUpUser.useMutation({
		onSuccess: ({ user }) => {
			toast.success(`${user} is set up on the host.`);
			void utils.remoteHost.health.invalidate();
		},
		onError,
	});
	// An account turned on starts its own sign-in on the host right away.
	const signInOnTurnOn = useRef<string | null>(null);
	const setGithubOnHost = electronTrpc.remoteHost.setGithubOnHost.useMutation({
		onSuccess: () => {
			const login = signInOnTurnOn.current;
			signInOnTurnOn.current = null;
			if (login) startHostSignIn.mutate({ login });
			return refresh();
		},
		onError,
	});
	const githubAccounts = current?.githubAccounts ?? [];
	const toggleGithubAccount = (login: string, on: boolean) => {
		const account = githubAccounts.find((a) => a.login === login);
		signInOnTurnOn.current = on && !account?.hostSignIn ? login : null;
		setGithubOnHost.mutate(
			githubAccounts
				.filter((account) => (account.login === login ? on : account.onHost))
				.map((account) => account.login),
		);
	};
	const renew = electronTrpc.remoteHost.renewClaudeToken.useMutation({
		onSuccess: () => {
			void utils.remoteHost.health.invalidate();
			return refresh();
		},
		onError,
	});
	// The connection check's own fixes; each runs the check again when it lands.
	const signInAws = electronTrpc.remoteHost.signInAws.useMutation({
		onSuccess: () => {
			utils.remoteHost.health.invalidate();
			utils.remoteHost.awsInstances.invalidate();
			utils.remoteHost.awsHostProfiles.invalidate();
		},
		onError,
	});
	const rebootHost = electronTrpc.remoteHost.rebootHost.useMutation({
		onSuccess: () =>
			toast.success("The host is rebooting. Check again in a minute."),
		onError,
	});
	// A GitHub sign-in of the host's own, one account at a time: the device
	// flow's code shows in the row, and the poll runs on GitHub's interval
	// until the approval lands, the flow fails, or Cancel. Held in refs so
	// the effect depends on the code alone (as Connections does).
	const [hostSignIn, setHostSignIn] = useState<{
		login: string;
		deviceCode: string;
		userCode: string;
		verificationUri: string;
		intervalSeconds: number;
	} | null>(null);
	const startHostSignIn =
		electronTrpc.remoteHost.githubHostSignInStart.useMutation({
			onSuccess: (code, { login }) => setHostSignIn({ ...code, login }),
			onError,
		});
	const pollHostSignIn =
		electronTrpc.remoteHost.githubHostSignInPoll.useMutation();
	const pollHostSignInRef = useRef(pollHostSignIn);
	pollHostSignInRef.current = pollHostSignIn;
	const refreshRef = useRef(refresh);
	refreshRef.current = refresh;
	useEffect(() => {
		if (!hostSignIn) return;
		let cancelled = false;
		let timer: ReturnType<typeof setTimeout>;
		const tick = (delaySeconds: number) => {
			timer = setTimeout(async () => {
				if (cancelled) return;
				try {
					const result = await pollHostSignInRef.current.mutateAsync({
						deviceCode: hostSignIn.deviceCode,
						login: hostSignIn.login,
					});
					if (cancelled) return;
					if (result.state === "signed-in") {
						toast.success(
							`${result.login} is signed in on the host. It refreshes its own token there now.`,
						);
						setHostSignIn(null);
						void refreshRef.current();
						return;
					}
					tick(result.intervalSeconds ?? delaySeconds);
				} catch (error) {
					if (cancelled) return;
					toast.error(error instanceof Error ? error.message : String(error));
					setHostSignIn(null);
				}
			}, delaySeconds * 1000);
		};
		tick(hostSignIn.intervalSeconds);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [hostSignIn]);
	// Claude Code's connectors signed in here, and which the host has its own sign-in for.
	const mcpConnectors = electronTrpc.remoteHost.mcpConnectors.useQuery(
		undefined,
		{ enabled: Boolean(current?.host) },
	);
	const mcpWaiting = (mcpConnectors.data ?? []).filter((c) => !c.hostSignIn);
	const signInName = (service: SignInFor) =>
		service.startsWith("mcp:")
			? (mcpConnectors.data?.find((c) => `mcp:${c.key}` === service)?.name ??
				"The connector")
			: OWN_SIGN_IN_NAMES[service as OwnSignIn];
	// A sign-in of the host's own (Jira, Notion, a Claude Code connector), one at a time: the service's
	// page opens in the browser, and this asks every 2s whether it came
	// back, until it lands or fails. The next one waiting starts after it.
	const [ownSignIn, setOwnSignIn] = useState<{
		service: SignInFor;
		state: string;
	} | null>(null);
	const ownQueue = useRef<SignInFor[]>([]);
	// The one running now, from its start until it lands or fails.
	const ownBusy = useRef<SignInFor | null>(null);
	const startOwnSignIn = electronTrpc.remoteHost.ownHostSignInStart.useMutation(
		{
			onSuccess: ({ state }, { service }) =>
				setOwnSignIn({ service: service as SignInFor, state }),
			onError: (error) => {
				onError(error);
				startNextOwnSignIn();
			},
		},
	);
	const startNextOwnSignIn = () => {
		const service = ownQueue.current.shift() ?? null;
		ownBusy.current = service;
		if (service) startOwnSignIn.mutate({ service });
	};
	const queueOwnSignIn = (service: SignInFor) => {
		if (ownQueue.current.includes(service) || ownBusy.current === service)
			return;
		ownQueue.current.push(service);
		if (!ownBusy.current) startNextOwnSignIn();
	};
	const ownSignInResult =
		electronTrpc.remoteHost.ownHostSignInResult.useMutation();
	const ownSignInResultRef = useRef(ownSignInResult);
	ownSignInResultRef.current = ownSignInResult;
	const mcpRefreshRef = useRef(() =>
		utils.remoteHost.mcpConnectors.invalidate(),
	);
	const signInNameRef = useRef(signInName);
	signInNameRef.current = signInName;
	const startNextRef = useRef(startNextOwnSignIn);
	startNextRef.current = startNextOwnSignIn;
	useEffect(() => {
		if (!ownSignIn) return;
		const name = signInNameRef.current(ownSignIn.service);
		const timer = setInterval(async () => {
			const result = await ownSignInResultRef.current
				.mutateAsync(ownSignIn)
				.catch((error: unknown) => ({
					status: "failed" as const,
					error: error instanceof Error ? error.message : String(error),
				}));
			if (result.status === "pending") return;
			setOwnSignIn(null);
			if (result.status === "connected") {
				toast.success(
					`${name} is signed in on the host. It refreshes its own token there now.`,
				);
				void refreshRef.current();
				void mcpRefreshRef.current();
			} else toast.error(`${name} sign-in on the host: ${result.error}`);
			startNextRef.current();
		}, 2000);
		return () => clearInterval(timer);
	}, [ownSignIn]);
	// A switch flips at once; writing on the host (an SSM connection, about
	// 8 seconds) happens behind it. Flips made meanwhile go out as one write
	// when it lands; a failed write puts the switches back and says why.
	const [wanted, setWanted] = useState<string[] | null>(null);
	const wantedRef = useRef<string[] | null>(null);
	wantedRef.current = wanted;
	// Jira or Notion turned on starts the host's own sign-in for it once the
	// token write lands, when this computer has it and the host has none.
	const turnedOn = useRef<OwnSignIn[]>([]);
	const setConnectors = electronTrpc.remoteHost.setConnectors.useMutation({
		onSuccess: ({ kept }, sent) => {
			const services = turnedOn.current;
			turnedOn.current = [];
			for (const service of services)
				if (
					sent.includes(service) &&
					kept.includes(service) &&
					!current?.host?.[OWN_SIGN_IN_FLAG[service]]
				)
					queueOwnSignIn(service);
		},
		onSettled: async (_data, error, sent) => {
			await refresh();
			const latest = wantedRef.current;
			if (error) setWanted(null);
			else if (latest && latest.join() !== sent.join())
				setConnectors.mutate(latest as HostConnectorId[]);
			else setWanted(null);
		},
	});
	const onHost = new Set(wanted ?? current?.host?.connectors ?? []);
	// Like the connectors, a switch flips at once and its part is copied to
	// the host behind it. The main process owns that copy: it goes on when
	// this page is left, flips made meanwhile go out as one sync when it
	// lands, and `get` shows it all (the parts under way, the ones queued,
	// why the last one failed) wherever this page is opened again.
	const syncSetup = electronTrpc.remoteHost.syncClaudeSetup.useMutation({
		onSettled: refresh,
		onError,
	});
	const setupSync = current?.claudeSetupSync;
	const syncingSetup = !!setupSync?.parts;
	const setupParts = new Set<SetupPartId>(
		setupSync?.next ??
			setupSync?.parts ??
			(current?.host?.claudeSetup as SetupPartId[] | undefined) ??
			[],
	);
	const toggleSetupPart = (id: SetupPartId, on: boolean) => {
		const next = new Set(setupParts);
		if (on) next.add(id);
		else next.delete(id);
		syncSetup.mutate(
			SETUP_PARTS.map(([part]) => part).filter((part) => next.has(part)),
		);
	};
	const toggleAllSetupParts = (on: boolean) =>
		syncSetup.mutate(on ? SETUP_PARTS.map(([part]) => part) : []);
	const toggleConnector = (name: HostConnectorId, on: boolean) => {
		const next = new Set(onHost);
		if (on) next.add(name);
		else next.delete(name);
		setConnectorList(CONNECTORS.map(([id]) => id).filter((id) => next.has(id)));
	};
	const setConnectorList = (list: HostConnectorId[]) => {
		for (const service of OWN_SIGN_INS)
			if (list.includes(service) && !onHost.has(service))
				turnedOn.current.push(service);
		setWanted(list);
		if (!setConnectors.isPending) setConnectors.mutate(list);
	};
	const signingIn =
		renew.isPending ||
		(setOn.isPending && setOn.variables === true && !current?.hasClaudeToken) ||
		(use.isPending && !current?.hasClaudeToken);
	// The first session on a host that is off signs in to Claude from outside this page.
	const awaitingClaude =
		signingIn ||
		addSsh.isPending ||
		(!!current?.host && !current.hasClaudeToken);
	// The link, for a tab that never came up, and a box for the code Claude's
	// sign-in page may show (on Windows it always does).
	const claudeSignIn = electronTrpc.remoteHost.claudeSignIn.useQuery(
		undefined,
		{ refetchInterval: awaitingClaude ? 1000 : false },
	);
	const signInPrompt = awaitingClaude ? claudeSignIn.data : null;
	const [claudeCode, setClaudeCode] = useState("");
	const sendClaudeCode = electronTrpc.remoteHost.submitClaudeCode.useMutation({
		onSuccess: () => {
			setClaudeCode("");
			void claudeSignIn.refetch();
		},
		onError,
	});
	useEffect(() => {
		if (!awaitingClaude) sendClaudeCode.reset();
	}, [awaitingClaude, sendClaudeCode.reset]);

	const { data: saved } = electronTrpc.remoteHost.awsSettings.useQuery();
	const { data: profiles = [], isSuccess: isProfilesRead } =
		electronTrpc.remoteHost.awsProfiles.useQuery();
	// No profile picked and no [default] in the AWS config: Odin uses this one.
	const { data: fallbackProfile } =
		electronTrpc.remoteHost.awsFallbackProfile.useQuery();
	const save = electronTrpc.remoteHost.setAwsSettings.useMutation({
		onSuccess: () => utils.remoteHost.awsSettings.invalidate(),
		onError,
	});

	const [profile, setProfile] = useState("");
	const [region, setRegion] = useState(DEFAULT_REGION);
	const [user, setUser] = useState("ubuntu");
	// What every host gets at setup (shared/host-setup), saved with the picker's settings.
	const [hostPolicyArn, setHostPolicyArn] = useState("");
	const [hostPackages, setHostPackages] = useState("");
	const [loaded, setLoaded] = useState(false);
	useEffect(() => {
		if (!saved || loaded) return;
		setProfile(saved.profile ?? "");
		setRegion(saved.region ?? DEFAULT_REGION);
		setHostPolicyArn(saved.hostPolicyArn ?? "");
		setHostPackages(saved.hostPackages ?? "");
		setLoaded(true);
	}, [saved, loaded]);

	const target = { profile: profile || undefined, region: region || undefined };
	const persist = (next: {
		profile?: string;
		region?: string;
		hostPolicyArn?: string;
		hostPackages?: string;
	}) => {
		const policy = (next.hostPolicyArn ?? hostPolicyArn).trim();
		const packages = (next.hostPackages ?? hostPackages).trim();
		save.mutate({
			profile: (next.profile ?? profile) || undefined,
			region: (next.region ?? region) || undefined,
			tags: [],
			// A field still holding a typo keeps what was saved until it is fixed.
			hostPolicyArn:
				(hostPolicyArnProblem(policy) ? saved?.hostPolicyArn : policy) ||
				undefined,
			hostPackages:
				(hostPackagesProblem(packages) ? saved?.hostPackages : packages) ||
				undefined,
		});
	};
	/** A host setup field on blur: a typo reads as one line and is not saved. */
	const saveHostSetup = (
		field: "hostPolicyArn" | "hostPackages",
		value: string,
	) => {
		const problem =
			field === "hostPolicyArn"
				? hostPolicyArnProblem(value)
				: hostPackagesProblem(value);
		if (problem) toast.error(problem);
		else persist({ [field]: value });
	};

	const instances = electronTrpc.remoteHost.awsInstances.useQuery(
		{ ...target, tags: [] },
		{ enabled: loaded, retry: false },
	);
	// Use on an instance: one call to the main process gives it SSM access,
	// starts it, waits for it and sets it up - whichever it still needs (up
	// to twenty minutes) - and it is then picked as the host. The main
	// process says which step it is on while that runs, so the step shows
	// again when this page is opened again meanwhile. One host at a time.
	const [uses, setUses] = useState<Record<string, UseState>>({});
	const pickHost = (
		id: string,
		name: string,
		tools: { claude: string | null },
	) => {
		setUses((prev) => ({ ...prev, [id]: { claude: tools.claude } }));
		instances.refetch();
		if (!tools.claude) {
			toast.error("The host is up, but setup could not install Claude on it.");
			return;
		}
		// The host in use already: picking it again would drop its connectors and setup.
		if (current?.host?.instanceId === id) {
			refresh();
			return;
		}
		use.mutate({
			...target,
			on: true,
			name,
			instanceId: id,
			user,
			reposRoot: "~/repos",
		});
	};
	const bringUp = electronTrpc.remoteHost.awsUseHost.useMutation({
		onSuccess: ({ id, tools }) =>
			pickHost(
				id,
				instances.data?.instances.find((instance) => instance.id === id)
					?.name ?? id,
				tools,
			),
		onError: (error, sent) => {
			// The row says why, and Use stays there to try again once it is fixed.
			setUses((prev) => ({ ...prev, [sent.id]: { error: error.message } }));
			instances.refetch();
		},
	});

	const hostStep = electronTrpc.remoteHost.awsHostStep.useQuery(undefined, {
		enabled: loaded,
		refetchInterval: (query) =>
			bringUp.isPending || addSsh.isPending || query.state.data ? 1000 : false,
	});
	/** A host under way, from here or a page opened before: every Use waits for it. */
	const busy =
		bringUp.isPending || addSsh.isPending || use.isPending || !!hostStep.data;
	/** The step Use is on for this instance, to read on its button; null when it is not under way. */
	const stepOf = (id: string) =>
		hostStep.data?.action === "use" && hostStep.data.id === id
			? HOST_STEPS[hostStep.data.step]
			: bringUp.isPending && bringUp.variables?.id === id
				? HOST_STEPS.checking
				: null;

	const error = instances.error;
	// Not `error`: each search clears it, and coming back from the browser starts
	// one, which would take the sign-in off screen halfway.
	const hasNoAwsYet =
		isProfilesRead &&
		!profiles.length &&
		!instances.data &&
		instances.errorUpdateCount > 0;
	// AWS's hosts are offered until one is in use, so also beside machines
	// over SSH; there, only when the account has some.
	const offersAws =
		!current?.host ||
		(!!current.host.address && !!instances.data?.instances.length);
	const [advancedOpen, setAdvancedOpen] = useState(false);
	// Only the profiles that can use the hosts can be picked. None found (no
	// host yet, or signed out everywhere) leaves them all open. The saved
	// region, so typing one doesn't check every profile per key.
	const hostProfiles = electronTrpc.remoteHost.awsHostProfiles.useQuery(
		{ region: saved?.region ?? DEFAULT_REGION },
		{ enabled: loaded && advancedOpen, staleTime: 5 * 60_000 },
	);
	const cannotUseHosts = (name: string) =>
		!!hostProfiles.data?.length && !hostProfiles.data.includes(name);
	// What the host gets: one line, its switches behind Choose.
	const [choosing, setChoosing] = useState(false);
	// Every Odin = host instance in the account and region, narrowed by the search.
	const [search, setSearch] = useState("");
	const needle = search.trim().toLowerCase();
	const shownInstances = (instances.data?.instances ?? []).filter(
		(instance) =>
			!needle ||
			instance.name.toLowerCase().includes(needle) ||
			instance.id.toLowerCase().includes(needle),
	);
	// Connect picks the host itself: one that is running and SSM can reach,
	// else one that is running, else any. Every other one joins its cluster.
	const rank = (instance: { state: string; ssmOnline: boolean }) =>
		(instance.state === "running" ? 2 : 0) + (instance.ssmOnline ? 1 : 0);
	const best = [...(instances.data?.instances ?? [])].sort(
		(a, b) => rank(b) - rank(a),
	)[0];

	// Held open while a connect is running, failed or waits for a password.
	const sshOpen =
		sshOpenChosen || addSsh.isPending || !!addSsh.error || !!passwordFor;

	return (
		<SettingsSection
			title="Remote host"
			description="Run new sessions on another machine, so they keep going with this computer shut: an EC2 instance in your AWS account, reached with your AWS sign-in over Systems Manager (no open port or SSH key), or a Linux machine you can SSH into."
			info={<SetUpYourOwnHost />}
		>
			{current?.sshHosts.map((machine) => (
				<SshMachineRow
					key={machine.instanceId}
					machine={machine}
					onChanged={refresh}
				/>
			))}
			{signInPrompt && (
				<SettingRow
					label="Sign in to Claude for the host"
					stacked
					description={
						<span className="select-text cursor-text">
							Odin opened Claude's sign-in page in your browser. Approve there.
							If the page shows a code, paste it here.
							<span className="mt-2 flex items-start gap-2">
								<span className="min-w-0 break-all font-mono text-xs">
									{signInPrompt.url}
								</span>
								<Button
									size="sm"
									variant="outline"
									className="shrink-0"
									onClick={() =>
										navigator.clipboard
											.writeText(signInPrompt.url)
											.then(() => toast.success("Link copied."))
									}
								>
									<LuCopy className="size-3.5" />
									Copy
								</Button>
							</span>
						</span>
					}
				>
					{sendClaudeCode.isSuccess && !signInPrompt.awaitingCode ? (
						<span className="flex items-center gap-2 text-sm text-muted-foreground">
							<LuLoaderCircle className="size-3.5 animate-spin" />
							Checking the code...
						</span>
					) : (
						<form
							className="flex gap-2"
							onSubmit={(event) => {
								event.preventDefault();
								if (claudeCode.trim())
									sendClaudeCode.mutate({ code: claudeCode });
							}}
						>
							<Input
								value={claudeCode}
								onChange={(event) => setClaudeCode(event.target.value)}
								placeholder="Paste the code from the Claude page"
								aria-label="Paste the code from the Claude page"
								className="font-mono"
							/>
							<Button
								type="submit"
								size="sm"
								disabled={
									!claudeCode.trim() ||
									!signInPrompt.awaitingCode ||
									sendClaudeCode.isPending
								}
							>
								Submit
							</Button>
						</form>
					)}
				</SettingRow>
			)}
			{current?.host && (
				<SettingRow
					label={
						<span className="flex items-center gap-2">
							{[current.host, ...current.cluster]
								.map((host) => host.name || host.instanceId)
								.join(", ")}
							<HostStatusPill />
						</span>
					}
					description={
						<span className="select-text cursor-text">
							Each new session starts on the host with the most free memory. You
							are <span className="font-mono">{current.host.user}</span>, repos
							in <span className="font-mono">{current.host.reposRoot}</span>
						</span>
					}
				/>
			)}
			{current?.host && (
				<SettingRow
					label="Run new sessions on the host"
					htmlFor="remote-host-on"
					description={
						current.host.on
							? "On. Turn it off to start new sessions on this computer."
							: "Off: new sessions start on this computer, unless you turn on Remote when you start one."
					}
				>
					<Switch
						id="remote-host-on"
						checked={current.host.on}
						disabled={setOn.isPending}
						onCheckedChange={(on) => setOn.mutate(on)}
					/>
				</SettingRow>
			)}
			{current?.host && (
				<HostHealthRow
					hostUser={current.hostUser}
					fixing={
						renew.isPending
							? "claude"
							: signInAws.isPending
								? "aws"
								: setUpUser.isPending
									? "setup"
									: bringUp.isPending
										? "start"
										: rebootHost.isPending
											? "reboot"
											: null
					}
					onFix={(fix) => {
						const host = current.host;
						if (!host) return;
						if (fix === "claude") renew.mutate();
						else if (fix === "aws") signInAws.mutate();
						else if (fix === "setup") setUpUser.mutate(current.hostUser);
						else if (fix === "start")
							bringUp.mutate({
								profile: host.profile,
								region: host.region,
								id: host.instanceId,
							});
						else rebootHost.mutate();
					}}
				/>
			)}
			{current?.host && (
				<SettingRow
					label="What the host gets"
					description={
						<span className="select-text cursor-text">
							{hostGetsSummary(onHost, setupParts)} Never your Claude login or
							history.
						</span>
					}
				>
					<Button
						size="sm"
						variant="ghost"
						aria-expanded={choosing}
						onClick={() => setChoosing((open) => !open)}
					>
						{choosing ? "Done" : "Choose"}
					</Button>
				</SettingRow>
			)}
			{current?.host && choosing && (
				<>
					<SettingRow
						label="Connectors"
						stacked
						description={
							<span className="select-text cursor-text">
								Lets host sessions use them while this computer is off. Jira,
								Notion and Claude Code's connectors sign in on the host of their
								own, so they keep working there.
								{OWN_SIGN_INS.filter((service) => onHost.has(service)).map(
									(service) =>
										ownSignIn?.service === service ? (
											<span key={service} className="mt-1 block">
												Approve {OWN_SIGN_IN_NAMES[service]} in your browser...
											</span>
										) : (
											!current.host?.[OWN_SIGN_IN_FLAG[service]] && (
												<span key={service} className="mt-1 block">
													{OWN_SIGN_IN_NAMES[service]} uses this computer's
													token until you{" "}
													<button
														type="button"
														className="underline underline-offset-2"
														onClick={() => queueOwnSignIn(service)}
													>
														approve it for the host
													</button>
													.
												</span>
											)
										),
								)}
								{ownSignIn?.service.startsWith("mcp:") && (
									<span className="mt-1 block">
										Approve {signInName(ownSignIn.service)} in your browser...
									</span>
								)}
								{mcpWaiting.length > 0 && (
									<span className="mt-1 block">
										Claude Code's {mcpWaiting.map((c) => c.name).join(", ")}{" "}
										{mcpWaiting.length === 1 ? "uses" : "use"} this computer's
										sign-in until you{" "}
										<button
											type="button"
											className="underline underline-offset-2"
											onClick={() => {
												for (const { key } of mcpWaiting)
													queueOwnSignIn(`mcp:${key}`);
											}}
										>
											approve {mcpWaiting.length === 1 ? "it" : "them"} for the
											host
										</button>
										.
									</span>
								)}
								{setConnectors.isPending && (
									<span className="mt-1 block">Saving on the host...</span>
								)}
								{setConnectors.error && (
									<span className="mt-1 block text-destructive">
										{setConnectors.error.message}
									</span>
								)}
							</span>
						}
					>
						<SwitchGrid
							idPrefix="host-connector"
							items={CONNECTORS}
							isOn={(id) => onHost.has(id)}
							onToggle={toggleConnector}
							onToggleAll={(on) =>
								setConnectorList(on ? CONNECTORS.map(([id]) => id) : [])
							}
						/>
					</SettingRow>
					<SettingRow
						label="Claude setup"
						stacked
						description={
							<span className="select-text cursor-text">
								Copies ~/.claude to the host, never your login or history.
								{!!current.host.claudeSetupDropped?.length && (
									<details className="mt-1">
										<summary className="cursor-pointer">
											{current.host.claudeSetupDropped.length} hooks skipped
										</summary>
										<ul className="mt-1 space-y-0.5 font-mono text-xs">
											{current.host.claudeSetupDropped.map((hook) => (
												<li key={hook}>{hook}</li>
											))}
										</ul>
									</details>
								)}
								{setupSync?.error && (
									<span className="mt-1 block text-destructive">
										{setupSync.error}
									</span>
								)}
							</span>
						}
					>
						<SwitchGrid
							idPrefix="host-setup"
							items={SETUP_PARTS}
							isOn={(id) => setupParts.has(id)}
							onToggle={toggleSetupPart}
							onToggleAll={toggleAllSetupParts}
						/>
						<div className="mt-3 flex items-center justify-between gap-4">
							<span className="text-xs text-muted-foreground">
								{syncingSetup
									? "Copying to the host..."
									: current.host.claudeSetupSyncedAt
										? `Last synced ${new Date(
												current.host.claudeSetupSyncedAt,
											).toLocaleString(undefined, {
												dateStyle: "medium",
												timeStyle: "short",
											})}`
										: "Not synced yet"}
							</span>
							<Button
								size="sm"
								variant="outline"
								disabled={!setupParts.size || syncingSetup}
								title="Copy them again, after you change them on this computer"
								onClick={() =>
									syncSetup.mutate(
										SETUP_PARTS.map(([id]) => id).filter((id) =>
											setupParts.has(id),
										),
									)
								}
							>
								{syncingSetup ? "Syncing..." : "Sync again"}
							</Button>
						</div>
					</SettingRow>
					<BringCredentialsRow
						files={current.host.bringFiles ?? []}
						env={current.host.bringEnv ?? []}
						onSaved={refresh}
					/>
				</>
			)}
			{offersAws && (
				<>
					{hasNoAwsYet ? (
						<FirstAwsSignIn
							onSaved={() => {
								void utils.remoteHost.awsProfiles.invalidate();
								void utils.remoteHost.awsFallbackProfile.invalidate();
								void instances.refetch();
							}}
						/>
					) : error && awsSignInNeeded(error.message) ? (
						<SettingRow
							label="Sign in to AWS"
							description={`Your AWS sign-in for the ${profile || fallbackProfile || "default"} profile is missing or has run out. Odin opens the approval page in your browser.`}
						>
							<Button
								size="sm"
								disabled={signInAws.isPending}
								onClick={() =>
									signInAws.mutate({ profile: profile || undefined })
								}
							>
								{signInAws.isPending
									? "Approve in your browser..."
									: "Sign in to AWS"}
							</Button>
						</SettingRow>
					) : (
						error && (
							<SettingRow
								label="AWS did not answer"
								description={
									<span className="select-text cursor-text">
										{error.message}
									</span>
								}
							/>
						)
					)}
					{loaded && !hasNoAwsYet && (
						<SettingRow
							label="Hosts in this account"
							description={`Instances tagged Odin = host in the ${profile || fallbackProfile || "default"} profile, ${region || DEFAULT_REGION}. Connect runs new sessions on them, each on the one with the most free memory. A host made or tagged since the list loaded shows after Search again; one in another account shows after you change the profile under Advanced.`}
						>
							<Button
								size="sm"
								variant="outline"
								disabled={instances.isFetching}
								onClick={() => instances.refetch()}
							>
								{instances.isFetching ? "Searching..." : "Search again"}
							</Button>
							{best && (
								<Button
									size="sm"
									disabled={busy}
									title="Sets up the hosts here (SSM access, start, Claude, gh, tmux, git and the packages under Advanced) and starts each new session on the one with the most free memory"
									onClick={() => bringUp.mutate({ ...target, id: best.id })}
								>
									{stepOf(best.id) ?? "Connect"}
								</Button>
							)}
						</SettingRow>
					)}
					{instances.data && !error && shownInstances.length === 0 && (
						<SettingRow
							label={search.trim() ? "No matching hosts" : "No hosts here yet"}
							description={
								search.trim()
									? "No host matches the search."
									: "Only instances tagged Odin = host are listed. docs/remote-host.md in the Odin repo says how to make one."
							}
						/>
					)}
					{(instances.data?.instances.length ?? 0) > 5 && (
						<SettingRow
							label="Search"
							htmlFor="aws-search"
							description="By name or instance id."
						>
							<Input
								id="aws-search"
								className="w-64"
								placeholder="odin-remote, i-0a95..."
								value={search}
								onChange={(event) => setSearch(event.target.value)}
							/>
						</SettingRow>
					)}
					{instances.data?.truncated && (
						<SettingRow
							label={`The first ${shownInstances.length} instances`}
							description="The account has more. Add a tag above to narrow the list."
						/>
					)}
					{shownInstances.map((instance) => {
						const host = instance.privateIp ?? instance.publicIp;
						const last = uses[instance.id];
						const step = stepOf(instance.id);
						return (
							<SettingRow
								key={instance.id}
								label={instance.name}
								description={
									<span className="select-text cursor-text">
										{[
											instance.id,
											instance.type,
											instance.state,
											host,
											instance.ssmOnline ? "SSM online" : "SSM offline",
											step
												? "Connecting - a few minutes when it needs starting or access"
												: last && "error" in last
													? `Connect failed: ${last.error}`
													: last && "claude" in last
														? last.claude
															? "set up for sessions"
															: "setup could not install Claude"
														: null,
										]
											.filter(Boolean)
											.join(" - ")}
									</span>
								}
							></SettingRow>
						);
					})}
				</>
			)}
			<Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
				<CollapsibleTrigger asChild>
					<button
						type="button"
						className="flex items-center gap-1.5 px-4 py-3 text-left text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
					>
						<LuChevronDown
							className={`size-3.5 transition-transform ${advancedOpen ? "" : "-rotate-90"}`}
						/>
						Advanced
					</button>
				</CollapsibleTrigger>
				<CollapsibleContent className="divide-y divide-border border-t border-border">
					<SettingRow
						label="Claude on the host"
						description={
							signingIn
								? "Approve Claude in the browser window that opened."
								: current?.hasClaudeToken
									? "Signed in with your Claude plan. The host gets its own sign-in, so it offers extra usage at a usage limit. Sign in again if a host session asks you to log in."
									: "Turning the host on, or starting the first session there, opens your browser once to approve Claude. The host then signs in to your Claude plan on its own."
						}
					>
						{current?.hasClaudeToken && (
							<Button
								size="sm"
								variant="outline"
								disabled={signingIn}
								onClick={() => renew.mutate()}
							>
								Sign in again
							</Button>
						)}
					</SettingRow>
					{current?.host && githubAccounts.length > 0 && (
						<SettingRow
							label="GitHub accounts on the host"
							stacked
							description={
								<span className="select-text cursor-text">
									Sessions on the host use the account that owns the repo, else
									the main one. Turning an account on signs it in on the host,
									so pushes work with this computer shut. Anyone with a shell on
									the instance can use these tokens: keep personal accounts off
									a work host.
								</span>
							}
						>
							<div className="flex flex-col gap-2">
								{githubAccounts.map((account) => (
									<div
										key={account.login}
										className="flex flex-wrap items-center gap-3 text-sm"
									>
										<label
											htmlFor={`host-github-${account.login}`}
											className="flex items-center gap-2"
										>
											<Switch
												id={`host-github-${account.login}`}
												checked={account.onHost}
												disabled={setGithubOnHost.isPending || !!hostSignIn}
												onCheckedChange={(on) =>
													toggleGithubAccount(account.login, on)
												}
											/>
											{account.login}
											{account.main && (
												<span className="text-muted-foreground">(main)</span>
											)}
										</label>
										{account.onHost && hostSignIn?.login === account.login ? (
											<span className="select-text cursor-text text-muted-foreground">
												Enter{" "}
												<span className="font-mono text-foreground tracking-[.15em]">
													{hostSignIn.userCode}
												</span>{" "}
												at {hostSignIn.verificationUri} (opened in your
												browser), signed in as {account.login}.{" "}
												<button
													type="button"
													className="underline-offset-2 hover:underline"
													onClick={() => setHostSignIn(null)}
												>
													Cancel
												</button>
											</span>
										) : account.onHost ? (
											<>
												<span className="text-muted-foreground">
													{account.needsScopes
														? "Odin needs new permissions on the host."
														: account.hostSignIn
															? "Signed in on the host."
															: "Uses this computer's token."}
												</span>
												<Button
													size="sm"
													variant="outline"
													disabled={
														!!hostSignIn ||
														startHostSignIn.isPending ||
														setGithubOnHost.isPending
													}
													onClick={() =>
														startHostSignIn.mutate({ login: account.login })
													}
												>
													{account.hostSignIn
														? "Sign in again"
														: "Sign in on the host"}
												</Button>
											</>
										) : null}
									</div>
								))}
							</div>
						</SettingRow>
					)}
					{current?.host && (
						<SettingRow
							label="API key at the plan limit"
							htmlFor="remote-host-api-key"
							description={
								current.apiKeyFallback
									? `When a session there hits your plan's limit, it continues on ${current.customApiKeyEnd ? `your key ending ${current.customApiKeyEnd}` : "your ANTHROPIC_API_KEY"}, billed per token, until the limit resets.`
									: "Off: a session there that hits your plan's limit waits for it to reset."
							}
						>
							<Switch
								id="remote-host-api-key"
								checked={current.apiKeyFallback}
								disabled={setApiKeyFallback.isPending}
								onCheckedChange={(on) => setApiKeyFallback.mutate(on)}
							/>
						</SettingRow>
					)}
					{current?.host && current.apiKeyFallback && (
						<SettingRow
							label="Custom API key (optional)"
							htmlFor="remote-host-custom-key"
							description={
								current.customApiKeyEnd
									? `Saved, ending ${current.customApiKeyEnd}. Kept encrypted on this computer and sent to the host with each session.`
									: "Use this key instead of ANTHROPIC_API_KEY. Kept encrypted on this computer and sent to the host with each session."
							}
						>
							<div className="flex items-center gap-2">
								<Input
									id="remote-host-custom-key"
									type="password"
									autoComplete="off"
									className="w-56 font-mono text-xs"
									placeholder={
										current.customApiKeyEnd
											? `...${current.customApiKeyEnd}`
											: "sk-ant-..."
									}
									value={apiKeyDraft}
									onChange={(event) => setApiKeyDraft(event.target.value)}
									onKeyDown={(event) => {
										if (event.key === "Enter" && apiKeyDraft.trim())
											setCustomApiKey.mutate(apiKeyDraft);
									}}
								/>
								<Button
									size="sm"
									variant="outline"
									disabled={!apiKeyDraft.trim() || setCustomApiKey.isPending}
									onClick={() => setCustomApiKey.mutate(apiKeyDraft)}
								>
									Save
								</Button>
								{current.customApiKeyEnd && (
									<Button
										size="sm"
										variant="ghost"
										disabled={setCustomApiKey.isPending}
										onClick={() => setCustomApiKey.mutate("")}
									>
										Remove
									</Button>
								)}
							</div>
						</SettingRow>
					)}
					<SettingRow
						label="AWS profile"
						description={
							hostProfiles.isLoading
								? "Checking which profiles can use Odin hosts..."
								: hostProfiles.data?.length
									? "Only profiles that can use the Odin hosts in this region can be picked."
									: fallbackProfile
										? `From your AWS config. It has no default profile, so Odin uses ${fallbackProfile} until you pick another.`
										: "From your AWS config. Leave on Default to use the default profile."
						}
					>
						<Select
							value={profile || fallbackProfile || "__default"}
							onValueChange={(value) => {
								const next = value === "__default" ? "" : value;
								setProfile(next);
								persist({ profile: next });
							}}
						>
							<SelectTrigger className="w-64">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{!fallbackProfile && (
									<SelectItem value="__default" disabled={cannotUseHosts("")}>
										Default
									</SelectItem>
								)}
								{profiles.map((name) => (
									<SelectItem
										key={name}
										value={name}
										disabled={cannotUseHosts(name)}
									>
										{name}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</SettingRow>
					<SettingRow label="Region" htmlFor="aws-region">
						<Input
							id="aws-region"
							className="w-40"
							value={region}
							onChange={(event) => setRegion(event.target.value.trim())}
							onBlur={() => persist({ region })}
						/>
					</SettingRow>
					<SettingRow
						label="Instance login"
						htmlFor="aws-user"
						description={`The instance's own login with sudo: ubuntu on Ubuntu, ec2-user on Amazon Linux. Odin uses it only to set up and to keep your tokens. Your sessions run as your own user, ${current?.hostUser ?? "odin-<you>"}, so others on the same instance never share your files, Claude sign-in or tokens.`}
					>
						<Input
							id="aws-user"
							className="w-40"
							value={user}
							onChange={(event) => setUser(event.target.value.trim())}
						/>
					</SettingRow>
					<SettingRow
						label="Host policy (optional)"
						htmlFor="aws-host-policy"
						description="An IAM policy Use puts on the host's role beside SSM's, when it gives the host SSM access: what a plugin on the host needs, such as reading your secrets with the instance role."
					>
						<Input
							id="aws-host-policy"
							className="w-80 font-mono text-xs"
							placeholder="arn:aws:iam::123456789012:policy/odin-host"
							value={hostPolicyArn}
							onChange={(event) => setHostPolicyArn(event.target.value.trim())}
							onBlur={() => saveHostSetup("hostPolicyArn", hostPolicyArn)}
						/>
					</SettingRow>
					<SettingRow
						label="Packages (optional)"
						htmlFor="aws-host-packages"
						description="Installed on the host by Use, from its package manager, separated by spaces: the tools your plugins and skills run."
					>
						<Input
							id="aws-host-packages"
							className="w-80"
							placeholder="awscli jq mysql-client"
							value={hostPackages}
							onChange={(event) => setHostPackages(event.target.value)}
							onBlur={() => saveHostSetup("hostPackages", hostPackages)}
						/>
					</SettingRow>
				</CollapsibleContent>
			</Collapsible>
			{/* Most hosts are EC2 instances: adding a machine over SSH stays folded until asked for. */}
			<Collapsible open={sshOpen} onOpenChange={setSshOpen}>
				<CollapsibleTrigger asChild>
					<button
						type="button"
						className="flex w-full items-center gap-1.5 px-4 py-3 text-left text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
					>
						<LuChevronDown
							className={`size-3.5 transition-transform ${sshOpen ? "" : "-rotate-90"}`}
						/>
						Add a machine over SSH
					</button>
				</CollapsibleTrigger>
				<CollapsibleContent className="border-t border-border">
					<SettingRow
						label="Add a machine over SSH"
						stacked
						description={
							<span className="select-text cursor-text">
								Any Linux machine you can SSH into, with no AWS: an office
								server, a workstation, a VM. Type its address, or its name in
								~/.ssh/config. Odin logs in with your ssh-agent or a key in
								~/.ssh that has no passphrase; a machine that takes only a
								password asks for it once to add your key there. If you can run
								sudo there without a password, Connect sets the machine up like
								an AWS host: a Linux user of your own, the tools sessions need,
								sessions held to 80% of its memory, and each user's processes
								hidden from the others. Without sudo, it sets up only your own
								account.
								{addSsh.error && (
									<span className="mt-1 block text-destructive">
										{addSsh.error.message}
									</span>
								)}
								{passwordFor && !addSsh.isPending && !addSsh.error && (
									<span className="mt-1 block">
										The machine refused your keys but takes a password. Type{" "}
										{passwordFor}'s password once: Odin logs in with it, adds
										your key to ~/.ssh/authorized_keys there, and forgets it.
									</span>
								)}
								{addSsh.data &&
									"advice" in addSsh.data &&
									addSsh.data.advice && (
										<span className="mt-1 block">
											{addSsh.data.name} is connected. {addSsh.data.advice}
										</span>
									)}
							</span>
						}
					>
						<form
							className="flex flex-wrap items-center gap-2"
							onSubmit={(event) => {
								event.preventDefault();
								connectSsh();
							}}
						>
							<Input
								className="w-56"
								aria-label="Address of the machine"
								placeholder="Address or ssh name"
								value={ssh.address}
								onChange={(e) => editSsh({ address: e.target.value })}
							/>
							<Input
								className="w-36"
								aria-label="User on the machine"
								placeholder="User (optional)"
								value={ssh.user}
								onChange={(e) => editSsh({ user: e.target.value })}
							/>
							<Input
								className="w-32"
								aria-label="SSH port"
								inputMode="numeric"
								placeholder="Port (optional)"
								value={ssh.port}
								onChange={(e) =>
									editSsh({ port: e.target.value.replace(/\D/g, "") })
								}
							/>
							{passwordFor && (
								<Input
									className="w-48"
									type="password"
									autoComplete="off"
									autoFocus
									aria-label={`Password for ${passwordFor}`}
									placeholder={`Password for ${passwordFor}`}
									value={password}
									onChange={(e) => setPassword(e.target.value)}
								/>
							)}
							<Button
								type="submit"
								size="sm"
								disabled={
									!ssh.address.trim() || busy || (!!passwordFor && !password)
								}
							>
								{addSsh.isPending
									? HOST_STEPS[hostStep.data?.step ?? "checking"]
									: "Connect"}
							</Button>
						</form>
					</SettingRow>
				</CollapsibleContent>
			</Collapsible>
		</SettingsSection>
	);
}

/** A machine over SSH among the hosts: who you are there, its repos folder, Remove. */
function SshMachineRow({
	machine,
	onChanged,
}: {
	machine: ElectronRouterOutputs["remoteHost"]["get"]["sshHosts"][number];
	onChanged: () => void;
}) {
	const [folder, setFolder] = useState(machine.reposRoot);
	const onError = (error: { message: string }) => toast.error(error.message);
	const save = electronTrpc.remoteHost.setReposRoot.useMutation({
		onSuccess: onChanged,
		onError,
	});
	const remove = electronTrpc.remoteHost.removeSshHost.useMutation({
		onSuccess: onChanged,
		onError,
	});
	return (
		<SettingRow
			label={machine.name}
			description={
				<span className="select-text cursor-text">
					Over SSH. You are <span className="font-mono">{machine.user}</span>
					{machine.hasRoot
						? "."
						: ", without sudo: only that account is set up. Got sudo since? Connect it again."}
				</span>
			}
		>
			<span className="flex flex-wrap items-center gap-2">
				<Input
					className="w-44"
					aria-label={`Repos folder on ${machine.name}`}
					value={folder}
					onChange={(e) => setFolder(e.target.value)}
				/>
				<Button
					size="sm"
					variant="outline"
					disabled={
						!folder.trim() || folder === machine.reposRoot || save.isPending
					}
					onClick={() =>
						save.mutate({ instanceId: machine.instanceId, reposRoot: folder })
					}
				>
					Save repos folder
				</Button>
				<Button
					size="sm"
					variant="outline"
					disabled={remove.isPending}
					onClick={() => remove.mutate(machine.instanceId)}
				>
					{remove.isPending ? "Removing..." : "Remove"}
				</Button>
			</span>
		</SettingRow>
	);
}

/** One entry per line (a path may hold spaces), or for names, commas and spaces too. */
const listOf = (text: string, by = /\n/) =>
	text
		.split(by)
		.map((entry) => entry.trim())
		.filter(Boolean);
const namesOf = (text: string) => listOf(text, /[\s,]+/);

/**
 * Files and env vars from this computer, brought to the host one by one: a
 * private key, a tool's config, SNOWFLAKE_ACCOUNT. Nothing goes by default.
 * Each file lands at the same place in your own home there, mode 0600; the
 * env vars reach your host sessions only (main/lib/remote-host/local-credentials).
 */
function BringCredentialsRow({
	files,
	env,
	onSaved,
}: {
	files: string[];
	env: string[];
	onSaved: () => void;
}) {
	const [filesDraft, setFilesDraft] = useState(files.join("\n"));
	const [envDraft, setEnvDraft] = useState(env.join(" "));
	const save = electronTrpc.remoteHost.setBringCredentials.useMutation({
		onSuccess: () => {
			toast.success("Copied to the host");
			onSaved();
		},
		onError: (error) => {
			toast.error(error.message);
			onSaved();
		},
	});
	const changed =
		listOf(filesDraft).join("\n") !== files.join("\n") ||
		namesOf(envDraft).join(" ") !== env.join(" ");
	return (
		<SettingRow
			label="Files and env vars from this computer"
			stacked
			description={
				<span className="select-text cursor-text">
					Credentials your host sessions need, such as a private key or
					SNOWFLAKE_ACCOUNT. Nothing goes unless you list it here. Each file is
					copied to the same place in your own home on the host, readable only
					by you (mode 0600); the env vars reach only your sessions there.
				</span>
			}
		>
			<div className="space-y-2">
				<Textarea
					aria-label="Files to bring to the host, one per line"
					className="font-mono text-xs"
					placeholder={"~/.snowflake/rsa_key.p8\n~/.config/tool/credentials"}
					value={filesDraft}
					onChange={(event) => setFilesDraft(event.target.value)}
				/>
				<Input
					aria-label="Env var names to bring to the host"
					className="font-mono text-xs"
					placeholder="SNOWFLAKE_ACCOUNT SNOWFLAKE_USER"
					value={envDraft}
					onChange={(event) => setEnvDraft(event.target.value)}
				/>
				<div className="flex items-center justify-between gap-4">
					<span className="text-xs text-muted-foreground">
						{save.isPending
							? "Copying to the host..."
							: files.length || env.length
								? `${files.length} ${files.length === 1 ? "file" : "files"} and ${env.length} env ${env.length === 1 ? "var" : "vars"} go to the host, again every 30 minutes`
								: "Nothing goes to the host"}
					</span>
					<Button
						size="sm"
						variant="outline"
						disabled={save.isPending || !changed}
						onClick={() =>
							save.mutate({ files: listOf(filesDraft), env: namesOf(envDraft) })
						}
					>
						{save.isPending ? "Copying..." : "Save"}
					</Button>
				</div>
			</div>
		</SettingRow>
	);
}

/** "What the host gets" in one line: everything, or everything but what is off. */
function hostGetsSummary(
	connectors: Set<string>,
	setup: Set<SetupPartId>,
): string {
	const off = [
		...CONNECTORS.filter(([id]) => !connectors.has(id)),
		...SETUP_PARTS.filter(([id]) => !setup.has(id)),
	].map(([, label]) => label);
	if (!off.length)
		return "Everything: every connector and your whole Claude setup, so sessions there work as they do here.";
	if (off.length === CONNECTORS.length + SETUP_PARTS.length)
		return "Nothing: no connectors and none of your Claude setup.";
	return `Everything but ${off.join(", ")}.`;
}

/** Beside the host's name: Ready, or how many steps the connection check found missing. */
function HostStatusPill() {
	const { data: result, isFetching } = electronTrpc.remoteHost.health.useQuery(
		undefined,
		HEALTH_QUERY,
	);
	if (!result)
		return isFetching ? (
			<span className="inline-flex items-center gap-1.5 text-xs font-normal text-muted-foreground">
				<LuLoaderCircle className="size-3 animate-spin" />
				Checking...
			</span>
		) : null;
	const missing = result.checks.filter(
		(check) => check.state === "fail",
	).length;
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium",
				missing
					? "bg-destructive/15 text-destructive"
					: "bg-emerald-500/15 text-emerald-500",
			)}
		>
			<span className="size-1.5 rounded-full bg-current" />
			{missing
				? `${missing} ${missing === 1 ? "step" : "steps"} missing`
				: "Ready"}
		</span>
	);
}

/**
 * A group of switches as tiles, led by an All tile that is on when every
 * switch is, and flips them all.
 */
function SwitchGrid<Id extends string>({
	idPrefix,
	items,
	isOn,
	onToggle,
	onToggleAll,
}: {
	idPrefix: string;
	items: readonly (readonly [Id, string])[];
	isOn: (id: Id) => boolean;
	onToggle: (id: Id, on: boolean) => void;
	onToggleAll: (on: boolean) => void;
}) {
	const tile =
		"flex cursor-pointer items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-sm transition-colors hover:bg-accent/40";
	return (
		<div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-2">
			<label
				htmlFor={`${idPrefix}-all`}
				className={cn(tile, "bg-muted/40 font-medium")}
			>
				All
				<Switch
					id={`${idPrefix}-all`}
					checked={items.every(([id]) => isOn(id))}
					onCheckedChange={onToggleAll}
				/>
			</label>
			{items.map(([id, label]) => (
				<label key={id} htmlFor={`${idPrefix}-${id}`} className={tile}>
					<span className="truncate">{label}</span>
					<Switch
						id={`${idPrefix}-${id}`}
						checked={isOn(id)}
						onCheckedChange={(on) => onToggle(id, on)}
					/>
				</label>
			))}
		</div>
	);
}

/** One health query for the check and the pill beside the host's name. */
const HEALTH_QUERY = {
	retry: false,
	refetchOnWindowFocus: false,
	staleTime: 5 * 60_000,
} as const;

const HEALTH_ICONS = {
	ok: <LuCircleCheck className="size-4 shrink-0 text-emerald-500" />,
	fail: <LuCircleX className="size-4 shrink-0 text-destructive" />,
	warn: <LuTriangleAlert className="size-4 shrink-0 text-amber-500" />,
	skipped: <LuCircleMinus className="size-4 shrink-0 text-muted-foreground" />,
} as const;

/** A failed step's button, by its fix (main/lib/remote-host/host-health HealthFix). */
type HealthFix = NonNullable<
	NonNullable<
		ElectronRouterOutputs["remoteHost"]["health"]
	>["checks"][number]["fix"]
>;

/**
 * Whether new sessions can start on the host: each step they need, done or
 * missing, and beside a missing one Odin can fix from here, its button. Runs
 * when the page opens, on Check again and after a fix; it logs in to the
 * host, so it takes seconds.
 */
function HostHealthRow({
	hostUser,
	fixing,
	onFix,
}: {
	hostUser: string;
	/** The fix under way, from here or the rest of the page. */
	fixing: HealthFix | null;
	onFix: (fix: HealthFix) => void;
}) {
	const health = electronTrpc.remoteHost.health.useQuery(
		undefined,
		HEALTH_QUERY,
	);
	// Only the steps that need something show; the rest are one click away.
	const [showAll, setShowAll] = useState(false);
	const checking = health.isFetching || !!fixing;
	const result = health.data;
	const missing =
		result?.checks.filter((check) => check.state === "fail").length ?? 0;
	const shown =
		result?.checks.filter(
			(check) => showAll || check.state === "fail" || check.state === "warn",
		) ?? [];
	const FIX_LABELS: Record<HealthFix, [string, string]> = {
		claude: ["Sign in to Claude", "Approve in your browser..."],
		aws: ["Sign in to AWS", "Approve in your browser..."],
		setup: [`Set up ${hostUser}`, "Setting up..."],
		start: ["Start host", "Starting..."],
		reboot: ["Reboot host", "Rebooting..."],
	};
	return (
		<SettingRow
			label="Connection check"
			stacked
			description={
				<span className="select-text cursor-text">
					{health.isFetching && !result
						? "Checking what new sessions on the host need..."
						: health.error
							? `The check could not run: ${health.error.message}`
							: !result
								? null
								: result.healthy
									? "New sessions can start on the host."
									: `New sessions can't start on the host until ${missing === 1 ? "this step is" : `these ${missing} steps are`} fixed.`}
					{result && (
						<span className="ml-1 text-muted-foreground">
							Checked {new Date(result.at).toLocaleTimeString()}.
						</span>
					)}
				</span>
			}
		>
			<div className="flex flex-col gap-2">
				{shown.length > 0 && (
					<ul className="flex flex-col gap-1.5 text-sm">
						{shown.map((check) => (
							<li key={check.id} className="flex items-start gap-2">
								<span className="mt-0.5">{HEALTH_ICONS[check.state]}</span>
								<span
									className={cn(
										"min-w-0 flex-1 select-text cursor-text",
										check.state === "skipped" && "text-muted-foreground",
									)}
								>
									{check.label}
									{check.detail && (
										<span className="text-muted-foreground">
											{" - "}
											{check.detail}
										</span>
									)}
								</span>
								{check.fix && (
									<Button
										size="sm"
										className="h-7 shrink-0"
										variant={check.state === "fail" ? "default" : "outline"}
										disabled={checking}
										onClick={() => check.fix && onFix(check.fix)}
									>
										{FIX_LABELS[check.fix][fixing === check.fix ? 1 : 0]}
									</Button>
								)}
							</li>
						))}
					</ul>
				)}
				<div className="flex items-center gap-2">
					<Button
						size="sm"
						variant="outline"
						disabled={checking}
						onClick={() => void health.refetch()}
					>
						{health.isFetching && (
							<LuLoaderCircle className="size-4 animate-spin" />
						)}
						{health.isFetching ? "Checking..." : "Check again"}
					</Button>
					{result && (
						<Button
							size="sm"
							variant="ghost"
							onClick={() => setShowAll((all) => !all)}
						>
							{showAll
								? "Show only what needs a fix"
								: `Show all ${result.checks.length} checks`}
						</Button>
					)}
				</div>
			</div>
		</SettingRow>
	);
}

/** The (i) on Remote host: how to make an instance of your own show up here. */
function SetUpYourOwnHost() {
	return (
		<>
			<p className="font-medium">Set up your own host</p>
			<p>
				1. Launch an Ubuntu or Amazon Linux EC2 instance that can reach the
				internet. It needs no open port or SSH key.
			</p>
			<p>
				2. Tag it Odin = host. An instance launched from the account's odin-host
				launch template is tagged for you.
			</p>
			<p>
				3. Under Advanced, pick the instance's AWS profile and region, then
				select Use. The first setup takes a few minutes.
			</p>
			<p className="text-muted-foreground">
				Your AWS role needs ssm:StartSession, ssm:SendCommand,
				ssm:GetCommandInvocation and ec2-instance-connect:SendSSHPublicKey on
				instances tagged Odin = host.
			</p>
		</>
	);
}
