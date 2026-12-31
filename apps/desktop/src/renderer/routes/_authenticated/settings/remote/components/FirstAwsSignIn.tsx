import { Button } from "@odin/ui/button";
import { Input } from "@odin/ui/input";
import { useState } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { SettingRow } from "../../components/SettingsPage";
import { useAwsConnect } from "./useAwsConnect";

/** AWS on a computer with no AWS config: the access portal's address, and Odin does the rest. */
export function FirstAwsSignIn() {
	const { state, connect, status, onConnected } = useAwsConnect();
	const [typedUrl, setStartUrl] = useState<string>();
	const startUrl = typedUrl ?? state?.startUrl ?? "";
	const save = electronTrpc.remoteHost.awsSaveRole.useMutation({
		onSuccess: onConnected,
	});
	const error = save.error?.message ?? state?.error;
	const problem = error && (
		<span className="mt-1 block cursor-text select-text text-destructive">
			{error}
		</span>
	);

	if (state?.roles.length)
		return (
			<SettingRow
				label="Pick the AWS account and role"
				stacked
				description={
					<>
						You are signed in, but none of these can run sessions on an Odin
						computer yet. Ask whoever manages AWS for access, or pick one to set
						up a computer with.
						{problem}
					</>
				}
			>
				<div className="flex max-h-64 flex-col gap-1.5 overflow-y-auto">
					{state.roles.map((role) => (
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
			label="Your company's AWS address"
			stacked
			description={
				<>
					The AWS access portal: the page where you pick an AWS account. Odin
					finds the account, the role and the computer by itself.
					{problem}
				</>
			}
		>
			<form
				className="flex flex-wrap gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					connect.mutate({ startUrl: startUrl.trim() });
				}}
			>
				<Input
					value={startUrl}
					onChange={(event) => setStartUrl(event.target.value)}
					placeholder="https://acme.awsapps.com/start"
					aria-label="AWS access portal address"
					className="w-72"
				/>
				<Button type="submit" size="sm" disabled={!startUrl.trim() || !!status}>
					{status ?? "Connect"}
				</Button>
			</form>
		</SettingRow>
	);
}
