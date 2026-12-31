import { Button } from "@odin/ui/button";
import { Input } from "@odin/ui/input";
import { useState } from "react";
import { SettingRow } from "../../components/SettingsPage";
import { useAwsConnect } from "./useAwsConnect";

/** AWS on a computer with no AWS config: the access portal's address, and Odin does the rest. */
export function FirstAwsSignIn() {
	const { state, connect, status, error } = useAwsConnect();
	const [typedUrl, setStartUrl] = useState<string>();
	const startUrl = typedUrl ?? state?.startUrl ?? "";

	return (
		<SettingRow
			label="Your company's AWS address"
			stacked
			description={
				<>
					The AWS access portal: the page where you pick an AWS account. Odin
					finds the account, the role and the computer by itself.
					{error && (
						<span className="mt-1 block cursor-text select-text text-destructive">
							{error}
						</span>
					)}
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
