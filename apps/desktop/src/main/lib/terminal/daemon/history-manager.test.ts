import { describe, expect, it, mock } from "bun:test";

const opened: MockWriter[] = [];

/** Each await in the real writer is a disk write: give output time to arrive. */
const disk = () => new Promise((resolve) => setTimeout(resolve, 5));

class MockWriter {
	closed = false;
	written = "";
	async init(initial = ""): Promise<void> {
		await disk();
		this.written = initial;
	}
	async close(): Promise<void> {
		this.closed = true;
		await disk();
	}
	write(data: string): void {
		this.written += data;
	}
}

mock.module("../../terminal-history", () => ({
	HistoryReader: class {},
	HistoryWriter: class extends MockWriter {
		constructor() {
			super();
			opened.push(this);
		}
	},
	truncateUtf8ToLastBytes: (text: string) => text,
}));

const { HistoryManager } = await import("./history-manager");

describe("HistoryManager", () => {
	it("closes the previous writer when a pane re-attaches", async () => {
		opened.length = 0;
		const manager = new HistoryManager();
		const args = {
			paneId: "pane-1",
			workspaceId: "ws-1",
			cwd: "/tmp",
			cols: 80,
			rows: 24,
		};

		await manager.initHistoryWriter(args);
		await manager.initHistoryWriter(args);
		await manager.initHistoryWriter(args);

		expect(opened.length).toBe(3);
		// Every writer but the live one is closed - otherwise each re-attach
		// leaks a scrollback fd until the process runs out.
		expect(opened.map((w) => w.closed)).toEqual([true, true, false]);
	});

	it("keeps output that arrives while a pane re-attaches, once or twice at the same time", async () => {
		for (const attaches of [1, 2]) {
			const manager = new HistoryManager();
			const args = {
				paneId: "pane-1",
				workspaceId: "ws-1",
				cwd: "/tmp",
				cols: 80,
				rows: 24,
				initialScrollback: "before ",
			};
			const print = (data: string) =>
				manager.writeToHistory("pane-1", data, () => undefined);
			await manager.initHistoryWriter(args);
			opened.length = 0;

			const first = manager.initHistoryWriter(args);
			print("prompt ");
			const second =
				attaches === 2 &&
				manager.initHistoryWriter({
					...args,
					initialScrollback: "before prompt ",
				});
			await disk();
			print("after");
			await Promise.all([first, second]);

			expect(opened.at(-1)?.written).toBe("before prompt after");
			expect(opened.filter((w) => !w.closed)).toHaveLength(1);
		}
	});
});
