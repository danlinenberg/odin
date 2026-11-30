import {
	AlertDialog,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@odin/ui/alert-dialog";
import { Button } from "@odin/ui/button";
import { Kbd, KbdGroup } from "@odin/ui/kbd";
import { toast } from "@odin/ui/sonner";
import { cn } from "@odin/ui/utils";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import {
	HOTKEYS,
	type HotkeyId,
	LISTED_HOTKEYS,
	type ShortcutBinding,
	useBinding,
	useFormatBinding,
	useHotkeyDisplay,
	useHotkeyOverridesStore,
	useRecordHotkeys,
} from "renderer/hotkeys";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { DOUBLE_TAP_LABELS } from "shared/double-tap-keys";
import {
	SettingRow,
	SettingsPage,
	SettingsSection,
} from "../components/SettingsPage";

function HotkeyRow({
	id,
	label,
	description,
	isRecording,
	onStartRecording,
	onReset,
	onRemove,
}: {
	id: HotkeyId;
	label: string;
	description?: string;
	isRecording: boolean;
	onStartRecording: () => void;
	onReset: () => void;
	onRemove: () => void;
}) {
	const { keys } = useHotkeyDisplay(id);
	const isAssigned = useBinding(id) !== null;

	return (
		<div
			className={cn(
				"flex items-center justify-between gap-4 py-3 px-4 transition-colors",
				isRecording && "bg-destructive/5",
			)}
		>
			<div className="flex flex-col">
				<span className="text-sm text-foreground">{label}</span>
				{description && (
					<span className="text-xs text-muted-foreground">{description}</span>
				)}
			</div>
			<div className="flex items-center gap-2">
				<button
					type="button"
					onClick={onStartRecording}
					className={cn(
						"h-7 px-3 rounded-md border text-xs transition-colors",
						isRecording
							? "border-destructive/50 bg-destructive/10 text-destructive ring-2 ring-destructive/20"
							: "border-border bg-accent/20 text-foreground hover:bg-accent/40",
					)}
				>
					{isRecording ? (
						<span>Press a key…</span>
					) : (
						<KbdGroup>
							{keys.map((key) => (
								<Kbd key={key}>{key}</Kbd>
							))}
						</KbdGroup>
					)}
				</button>
				{isAssigned && (
					<Button variant="ghost" size="sm" onClick={onRemove}>
						Remove
					</Button>
				)}
				<Button variant="ghost" size="sm" onClick={onReset}>
					Reset
				</Button>
			</div>
		</div>
	);
}

/**
 * The key is recorded by Odin's own key listener, not the window: software
 * keyboards like Synergy send a bare modifier as a flags change the window
 * never sees, and may remap it on the way. Whatever arrives is what counts.
 */
function DoubleTapRow() {
	const utils = electronTrpc.useUtils();
	const { data: modifier, error } = electronTrpc.doubleTap.get.useQuery();
	const done = {
		onError: (error: { message: string }) => toast.error(error.message),
		onSettled: () => utils.doubleTap.get.invalidate(),
	};
	const record = electronTrpc.doubleTap.record.useMutation(done);
	const set = electronTrpc.doubleTap.set.useMutation(done);

	return (
		<SettingRow
			label="Double-tap to show or hide Odin"
			description={
				error ? (
					<span className="select-text cursor-text text-destructive">
						{error.message}
					</span>
				) : (
					"Tap a modifier twice, from any app or keyboard (Synergy too): Odin comes forward, or hides if it's already in front."
				)
			}
		>
			<button
				type="button"
				disabled={record.isPending || set.isPending}
				onClick={() => record.mutate()}
				className={cn(
					"h-7 px-3 rounded-md border text-xs transition-colors",
					record.isPending
						? "border-destructive/50 bg-destructive/10 text-destructive ring-2 ring-destructive/20"
						: "border-border bg-accent/20 text-foreground hover:bg-accent/40",
				)}
			>
				{record.isPending ? (
					<span>Double-tap a modifier…</span>
				) : modifier ? (
					<Kbd>{DOUBLE_TAP_LABELS[modifier]}</Kbd>
				) : (
					<span>Record</span>
				)}
			</button>
			{modifier && (
				<Button
					variant="ghost"
					size="sm"
					disabled={record.isPending || set.isPending}
					onClick={() => set.mutate({ modifier: null })}
				>
					Turn off
				</Button>
			)}
		</SettingRow>
	);
}

export const Route = createFileRoute("/_authenticated/settings/keyboard/")({
	component: KeyboardShortcutsPage,
});

function KeyboardShortcutsPage() {
	const [recordingId, setRecordingId] = useState<HotkeyId | null>(null);
	const [search, setSearch] = useState("");
	const query = search.trim().toLowerCase();
	const shownHotkeys = LISTED_HOTKEYS.filter((id) =>
		`${HOTKEYS[id].label} ${HOTKEYS[id].description ?? ""}`
			.toLowerCase()
			.includes(query),
	);
	const [pendingConflict, setPendingConflict] = useState<{
		targetId: HotkeyId;
		binding: ShortcutBinding;
		conflictId: HotkeyId;
	} | null>(null);

	const resetOverride = useHotkeyOverridesStore((s) => s.resetOverride);
	const resetAll = useHotkeyOverridesStore((s) => s.resetAll);
	const setOverride = useHotkeyOverridesStore((s) => s.setOverride);

	useRecordHotkeys(recordingId, {
		// New printable bindings follow the printed character (matches what the
		// user sees on their keyboard). F-keys / named keys are forced to
		// "named" by the recorder regardless of this preference.
		preferredMode: "logical",
		onSave: () => setRecordingId(null),
		onCancel: () => setRecordingId(null),
		onUnassign: () => setRecordingId(null),
		onConflict: (targetId, binding, conflictId) => {
			setPendingConflict({ targetId, binding, conflictId });
			setRecordingId(null);
		},
		onReserved: (_binding, info) => {
			if (info.severity === "error") {
				toast.error(info.reason);
				setRecordingId(null);
			} else {
				toast.warning(info.reason);
			}
		},
	});

	const { keys: showHotkeysKeys } = useHotkeyDisplay("SHOW_HOTKEYS");

	const handleStartRecording = (id: HotkeyId) => {
		setRecordingId((current) => (current === id ? null : id));
	};

	const handleConflictReassign = () => {
		if (!pendingConflict) return;
		setOverride(pendingConflict.conflictId, null);
		setOverride(pendingConflict.targetId, pendingConflict.binding);
		setPendingConflict(null);
	};

	const conflictDisplay = useFormatBinding(pendingConflict?.binding ?? null);

	return (
		<SettingsPage
			title="Keyboard"
			description={
				<>
					Shortcuts for every screen. Click one to record a new key. Press{" "}
					<KbdGroup>
						{showHotkeysKeys.map((key) => (
							<Kbd key={key}>{key}</Kbd>
						))}
					</KbdGroup>{" "}
					to open this page anytime.
				</>
			}
			action={
				<Button
					variant="outline"
					size="sm"
					onClick={() => {
						setRecordingId(null);
						resetAll();
					}}
				>
					Reset all
				</Button>
			}
		>
			<input
				type="search"
				value={search}
				onChange={(e) => setSearch(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Escape") setSearch("");
				}}
				placeholder="Search shortcuts"
				aria-label="Search shortcuts"
				className="mb-4 w-full rounded-md border border-border bg-card px-3 py-1.5 text-sm text-foreground outline-none placeholder:text-faint-foreground focus:border-primary"
			/>
			<SettingsSection title="Shortcuts">
				{shownHotkeys.length === 0 && (
					<p className="px-4 py-3 text-sm text-muted-foreground">
						No shortcut matches "{search.trim()}"
					</p>
				)}
				{shownHotkeys.map((id) => (
					<HotkeyRow
						key={id}
						id={id}
						label={HOTKEYS[id].label}
						description={HOTKEYS[id].description}
						isRecording={recordingId === id}
						onStartRecording={() => handleStartRecording(id)}
						onReset={() => {
							setRecordingId((current) => (current === id ? null : current));
							resetOverride(id);
						}}
						onRemove={() => {
							setRecordingId((current) => (current === id ? null : current));
							setOverride(id, null);
						}}
					/>
				))}
			</SettingsSection>

			<SettingsSection title="From any app">
				<DoubleTapRow />
			</SettingsSection>

			{/* Conflict dialog */}
			<AlertDialog
				open={!!pendingConflict}
				onOpenChange={() => setPendingConflict(null)}
			>
				<AlertDialogContent className="max-w-[380px] gap-0 p-0">
					<AlertDialogHeader className="px-4 pt-4 pb-2">
						<AlertDialogTitle className="font-medium">
							Shortcut already in use
						</AlertDialogTitle>
						<AlertDialogDescription asChild>
							<div className="text-muted-foreground space-y-1.5">
								<span className="block">
									{pendingConflict
										? `${conflictDisplay.text} is already assigned to "${
												HOTKEYS[pendingConflict.conflictId].label
											}".`
										: ""}
								</span>
								<span className="block">Would you like to reassign it?</span>
							</div>
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter className="px-4 pb-4 pt-2 flex-row justify-end gap-2">
						<Button
							variant="ghost"
							size="sm"
							onClick={() => setPendingConflict(null)}
						>
							Cancel
						</Button>
						<Button
							variant="secondary"
							size="sm"
							onClick={handleConflictReassign}
						>
							Reassign
						</Button>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</SettingsPage>
	);
}
