import { useEffect, useRef } from "react";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { useTaskMeta } from "../all/task-meta";
import { useAllItems } from "../all/use-all-items";
import { fileUnder } from "./file-under";

/** Rows one model call reads; the rest wait for the next pass. */
const BATCH = 100;

/**
 * The open rows in no project that `project`'s rule has not read yet. Each
 * row is read once per rule, so one you take out of the project stays out.
 */
export function unjudged<T extends { key: string }>(
	project: string,
	open: readonly T[],
	projectOf: Record<string, string>,
	judged: ReadonlySet<string>,
): T[] {
	return open.filter(
		(item) => !(item.key in projectOf) && !judged.has(`${project} ${item.key}`),
	);
}

/**
 * A project's "Assign here" rule files the open tasks it describes under the
 * project: the ones on your list when you write it, and each new one as its
 * feed brings it in. A small model reads the rule against the task titles.
 * Mounted once, in the Odin shell.
 */
export function useApplyProjectRules() {
	const rules = useTaskMeta((s) => s.projectRules);
	const projectOf = useTaskMeta((s) => s.projects);
	const judgedList = useTaskMeta((s) => s.ruleJudged);
	const customProjects = useTaskMeta((s) => s.customProjects);
	const all = useAllItems();
	const busy = useRef(false);
	useEffect(() => {
		if (busy.current) return;
		const judged = new Set(judgedList);
		// All's rows are the open ones.
		const open = all;
		for (const project of customProjects) {
			const rule = rules[project.id];
			if (!rule) continue;
			const batch = unjudged(project.id, open, projectOf, judged).slice(
				0,
				BATCH,
			);
			if (batch.length === 0) continue;
			busy.current = true;
			electronTrpcClient.backlogReview.relatedToProject
				.query({
					name: project.label,
					rule,
					inProject: open
						.filter((item) => projectOf[item.key] === project.id)
						.map((item) => item.title),
					items: batch.map(({ key, title, context }) => ({
						key,
						title,
						context,
					})),
				})
				.then((keys) => {
					const state = useTaskMeta.getState();
					// The rule may have changed, or a row been filed, while the model read.
					if (state.projectRules[project.id] !== rule) return;
					const picked = keys.filter((key) => !(key in state.projects));
					if (picked.length) fileUnder(picked, project.id);
					state.markRuleJudged(
						batch.map((item) => `${project.id} ${item.key}`),
					);
				})
				.catch(() => {})
				.finally(() => {
					busy.current = false;
				});
			// One call at a time: the next pass runs when this one's judged rows land.
			return;
		}
	}, [rules, projectOf, judgedList, customProjects, all]);
}
