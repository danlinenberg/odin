import { useEffect } from "react";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { AllItem, Band } from "./all-items";

export interface HandsOffNote {
	alone: boolean;
	line: string;
	/** What the task asks, for Sum it up. Missing on a verdict from before it. */
	sum?: string;
	/** What the task said when it was judged, so an edit asks again. */
	of: string;
}

/** Kept verdicts; more than MAX_JUDGED, so one on the list is never evicted. */
const MAX_KEPT = 400;
/** The tasks looked at, from the top of the list. */
const MAX_JUDGED = 200;
/** Few enough that the prompt fits a Windows command line. */
const BATCH = 20;

/**
 * Whether Odin can finish a task alone, per task key, with the line that says
 * why. The newest MAX_KEPT are kept.
 */
export const useHandsOff = create<{
	notes: Record<string, HandsOffNote>;
	add: (notes: Record<string, HandsOffNote>) => void;
}>()(
	persist(
		(set) => ({
			notes: {},
			add: (added) =>
				set((state) => {
					const rest = Object.entries(state.notes).filter(
						([key]) => !(key in added),
					);
					return {
						notes: Object.fromEntries(
							[...rest, ...Object.entries(added)].slice(-MAX_KEPT),
						),
					};
				}),
		}),
		{ name: "odin-task-hands-off" },
	),
);

const useJudging = create<{ busy: boolean; error: string | null }>(() => ({
	busy: false,
	error: null,
}));

const textOf = (item: AllItem, note = "") =>
	[item.body ?? "", note && `My notes: ${note}`].filter(Boolean).join("\n");

/** What is due or asked now first, then today, then the rest, else as listed. */
export function mostUrgent(
	items: AllItem[],
	bandFor: (item: AllItem) => Band,
): AllItem[] {
	const bands = items.map(bandFor);
	return (["now", "today", "later"] as const).flatMap((band) =>
		items.filter((_, i) => bands[i] === band),
	);
}

/** A short stamp of the task's words. */
export function stampOf(item: AllItem, note?: string): string {
	let hash = 5381;
	for (const char of `${item.title}\n${textOf(item, note)}`)
		hash = ((hash * 33) ^ (char.codePointAt(0) ?? 0)) >>> 0;
	return hash.toString(36);
}

/** The tasks with no verdict or summary, or one on words that have changed since. */
export function unjudged(
	items: AllItem[],
	notes: Record<string, HandsOffNote>,
	myNotes: Record<string, string>,
): AllItem[] {
	return items.slice(0, MAX_JUDGED).filter((item) => {
		const note = notes[item.key];
		return (
			note?.sum === undefined || note.of !== stampOf(item, myNotes[item.key])
		);
	});
}

/**
 * Judges the tasks that have no verdict yet, a batch at a time, while Tasks
 * is open. A failed call waits for Retry rather than looping.
 */
export function useJudgeHandsOff(
	items: AllItem[],
	myNotes: Record<string, string>,
) {
	const notes = useHandsOff((s) => s.notes);
	const { busy, error } = useJudging();
	const todo = unjudged(items, notes, myNotes);
	const next = todo.length > 0 && !busy && !error;
	// biome-ignore lint/correctness/useExhaustiveDependencies: one batch per turn of `next`; the rows are read when it starts
	useEffect(() => {
		if (!next) return;
		// Typing a note or a feed still loading: one call once it settles.
		const timer = setTimeout(() => {
			const batch = todo.slice(0, BATCH);
			useJudging.setState({ busy: true });
			electronTrpcClient.backlogReview.handsOff
				.mutate({
					items: batch.map((item) => ({
						key: item.key,
						title: item.title,
						source: item.source,
						text: textOf(item, myNotes[item.key]).slice(0, 2000),
					})),
				})
				.then((verdicts) => {
					const byKey = new Map(verdicts.map((v) => [v.key, v]));
					useHandsOff.getState().add(
						Object.fromEntries(
							batch.map((item) => {
								// One it left out says nothing, and isn't asked again.
								const {
									alone = false,
									line = "",
									sum = "",
								} = byKey.get(item.key) ?? {};
								const of = stampOf(item, myNotes[item.key]);
								return [item.key, { alone, line, sum, of }];
							}),
						),
					);
					useJudging.setState({ busy: false });
				})
				.catch((cause) =>
					useJudging.setState({
						busy: false,
						error: cause instanceof Error ? cause.message : String(cause),
					}),
				);
		}, 1500);
		return () => clearTimeout(timer);
	}, [next, todo.length]);
	return {
		notes,
		checking: todo.length,
		error,
		retry: () => useJudging.setState({ error: null }),
	};
}
