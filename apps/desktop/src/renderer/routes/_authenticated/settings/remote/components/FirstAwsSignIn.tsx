import { Button } from "@odin/ui/button";
import { Input } from "@odin/ui/input";
import { useState } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { SettingRow } from "../../components/SettingsPage";

/** AWS on a computer with no AWS config: the access portal, then an account and role in it. */
export function FirstAwsSignIn({ onSaved }: { onSaved: () => void }) {
	const [startUrl, setStartUrl] = useState("");
	const [region, setRegion] = useState("us-east-1");
	const save = electronTrpc.remoteHost.awsSaveRole.useMutation({
		onSuccess: onSaved,
	});
	const signIn = electronTrpc.remoteHost.awsFirstSignIn.useMutation({
		onSuccess: (roles) => {
			if (roles.length === 1 && roles[0]) save.mutate(roles[0]);
		},
	});
	// Also the roles of a sign-in approved while this was closed.
	const waiting = electronTrpc.remoteHost.awsRolesToPick.useQuery(undefined, {
		refetchInterval: 2_000,
	});
	const roles = signIn.data ?? waiting.data ?? [];
	const error = signIn.error ?? save.error;

	if (roles.length > 0)
		return (
			<SettingRow
				label="Pick the AWS account and role"
				stacked
				description={
					error ? (
						<span className="cursor-text select-text text-destructive">
							{error.message}
						</span>
					) : (
						"The one whose computers your sessions may run on."
					)
				}
			>
				<div className="flex max-h-64 flex-col gap-1.5 overflow-y-auto">
					{roles.map((role) => (
						<Button
							key={`${role.accountId}-${role.roleName}`}
							size="sm"
							variant="outline"
							className="justify-start"
							disabled={save.isPending}
							onClick={() => save.mutate(role)}
						>
							{role.accountName} ({role.accountId}) - {role.roleName}
						</Button>
					))}
				</div>
			</SettingRow>
		);
	return (
		<SettingRow
			label="Sign in to AWS"
			stacked
			description={
				<>
					Paste your company's AWS access portal address (the page where you
					pick an AWS account). Odin opens it in your browser to approve.
					{error && (
						<span className="mt-1 block cursor-text select-text text-destructive">
							{error.message}
						</span>
					)}
				</>
			}
		>
			<form
				className="flex flex-wrap gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					signIn.mutate({ startUrl: startUrl.trim(), region: region.trim() });
				}}
			>
				<Input
					value={startUrl}
					onChange={(event) => setStartUrl(event.target.value)}
					placeholder="https://acme.awsapps.com/start"
					aria-label="AWS access portal address"
					className="w-72"
				/>
				<Input
					value={region}
					onChange={(event) => setRegion(event.target.value)}
					aria-label="Region of the access portal"
					title="Region of the access portal"
					className="w-32"
				/>
				<Button
					type="submit"
					size="sm"
					disabled={!startUrl.trim() || signIn.isPending || save.isPending}
				>
					{signIn.isPending ? "Approve in your browser..." : "Sign in to AWS"}
				</Button>
			</form>
		</SettingRow>
	);
}
