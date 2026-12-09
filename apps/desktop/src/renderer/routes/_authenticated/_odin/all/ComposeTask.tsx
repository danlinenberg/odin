import { useState } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { usePersistedDraft } from "renderer/stores/chat-drafts";
import { BUTTON } from "../components/pill";
import { NewTaskFieldsPicker, TaskBox } from "../components/TaskBox";
import { parseTask, useMyTasks } from "../hooks/useOdinTasks";
import { applyNewTaskFields, NO_NEW_TASK_FIELDS } from "./new-task-fields";
import { useTaskMeta } from "./task-meta";

/**
 * The compose box above a task list. Its own component so a keystroke
 * re-renders the box, not every row of the list under it.
 * `fields` adds the status, priority and due pickers; `project` files every
 * task written here under that project. With `onRun` the box has a Run
 * button too: it adds the task the same way and hands back its row's key, for
 * the page to start a session on it.
 */
export function ComposeTask({
	draftKey,
	fields = false,
	project,
	onRun,
	placeholder = "What needs doing?",
}: {
	draftKey: string;
	fields?: boolean;
	project?: string;
	onRun?: (key: string) => void;
	placeholder?: string;
}) {
	const { add } = useMyTasks();
	const [draft, setDraft, markSent] = usePersistedDraft(draftKey);
	const [draftRepo, setDraftRepo] = useState("");
	const [draftFields, setDraftFields] = useState(NO_NEW_TASK_FIELDS);
	const { data: skills } = electronTrpc.skills.list.useQuery();
	const { data: docs } = electronTrpc.system.listDocs.useQuery();
	const { data: repos } = electronTrpc.repos.list.useQuery();
	const submit = (): string | undefined => {
		const id = add(draft, undefined, draftRepo);
		if (id && fields)
			applyNewTaskFields(`task:${id}`, parseTask(draft).title, draftFields);
		if (id && project) useTaskMeta.getState().setProject(`task:${id}`, project);
		markSent();
		setDraft("");
		setDraftRepo("");
		setDraftFields(NO_NEW_TASK_FIELDS);
		return id && `task:${id}`;
	};
	return (
		<TaskBox
			compact
			value={draft}
			skills={skills}
			docs={docs}
			repos={repos}
			repo={draftRepo}
			onRepoChange={setDraftRepo}
			placeholder={placeholder}
			onChange={setDraft}
			onSubmit={submit}
			onCancel={() => setDraft("")}
			submitLabel="Add task"
			extraFields={
				<>
					{fields && (
						<NewTaskFieldsPicker
							value={draftFields}
							onChange={setDraftFields}
						/>
					)}
					{onRun && (
						<button
							type="button"
							title="Add it to the project and start a session on it now. Tasks the session adds for this work are filed under the project too."
							disabled={!parseTask(draft).title}
							onClick={() => {
								const key = submit();
								if (key) onRun(key);
							}}
							className={`ml-auto rounded-[7px] [&+button]:ml-0 px-2.5 py-1 text-xs font-semibold disabled:opacity-40 ${BUTTON.secondary}`}
						>
							Run
						</button>
					)}
				</>
			}
		/>
	);
}
