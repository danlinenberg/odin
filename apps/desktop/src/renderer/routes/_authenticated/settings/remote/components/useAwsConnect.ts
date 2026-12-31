import { electronTrpc } from "renderer/lib/electron-trpc";

/** Connect AWS in one click: the main process runs it, this starts it and says where it is. */
export function useAwsConnect() {
	const utils = electronTrpc.useUtils();
	const { data: state } = electronTrpc.remoteHost.awsConnectState.useQuery(
		undefined,
		{ refetchInterval: 1_000 },
	);
	const onConnected = () => utils.remoteHost.invalidate();
	const connect = electronTrpc.remoteHost.awsConnect.useMutation({
		onSettled: onConnected,
	});
	const status =
		state?.step === "approve-aws"
			? "Approve AWS in your browser"
			: state?.step === "finding"
				? "Finding your computer..."
				: state?.step === "approve-claude"
					? "Approve Claude in your browser"
					: state?.step === "host"
						? "Setting up your computer. This can take some minutes"
						: null;
	const error = state?.error ?? connect.error?.message;
	return { state, connect, status, error, onConnected };
}
