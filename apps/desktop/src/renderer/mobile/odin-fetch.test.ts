import { expect, test } from "bun:test";

// The module reads the Capacitor bridge off window: none under test.
(globalThis as { window?: object }).window ??= {};
const { hostOnlyFetch, routedFetch, Silent, Unpaired, Unreachable } =
	await import("./odin-fetch");

const ok = (who: string) => new Response(who);

function setup(macFails: Error | null) {
	const calls: string[] = [];
	const mac = async (input: RequestInfo | URL) => {
		calls.push(`mac ${String(input)}`);
		if (macFails) throw macFails;
		return ok("mac");
	};
	const host = async (input: RequestInfo | URL) => {
		calls.push(`host ${String(input)}`);
		return ok("host");
	};
	return { calls, fetch: routedFetch(mac, () => host) };
}

test("the Mac answers while it's there; the host is never asked", async () => {
	const { calls, fetch } = setup(null);
	expect(await (await fetch("/trpc/reply")).text()).toBe("mac");
	expect(calls).toEqual(["mac /trpc/reply"]);
});

test("a Mac out of reach: the host answers what it can, and is asked first for a while", async () => {
	const { calls, fetch } = setup(new Unreachable("asleep"));
	expect(await (await fetch("/trpc/board,profiles?batch=1")).text()).toBe(
		"host",
	);
	expect(await (await fetch("/trpc/session?input=x")).text()).toBe("host");
	expect(calls).toEqual([
		"mac /trpc/board,profiles?batch=1",
		"host /trpc/board,profiles?batch=1",
		"host /trpc/session?input=x",
	]);
	// What only the Mac does says so, not "Couldn't connect".
	expect(fetch("/trpc/night")).rejects.toThrow("Your Mac is away");
	// A photo goes to the host too, for a reply to a session there.
	expect(await (await fetch("/upload?ext=png")).text()).toBe("host");
});

test("no host paired: the error says the Mac is out of reach", async () => {
	const fetch = routedFetch(
		async () => {
			throw new Unreachable("asleep");
		},
		() => null,
	);
	expect(fetch("/trpc/night")).rejects.toThrow("Can't reach your Mac");
});

test("paired with the host only: the host is asked what it answers, the rest says it needs the Mac", async () => {
	const calls: string[] = [];
	const fetch = hostOnlyFetch(async (input) => {
		calls.push(String(input));
		return ok("host");
	});
	expect(await (await fetch("/trpc/board,profiles?batch=1")).text()).toBe(
		"host",
	);
	expect(fetch("/trpc/night")).rejects.toThrow("needs Odin on your Mac");
	await Bun.sleep(0);
	expect(calls).toEqual(["/trpc/board,profiles?batch=1"]);
});

test("a Mac that got the request and was slow to answer is not retried on the host", async () => {
	const { calls, fetch } = setup(new TypeError("Odin is slow to answer."));
	expect(fetch("/trpc/reply")).rejects.toThrow("slow");
	await Bun.sleep(0);
	expect(calls).toEqual(["mac /trpc/reply"]);
});

test("a host that refuses the phone is told on, and never reads as the Mac unpairing it", async () => {
	let refused = 0;
	const fetch = routedFetch(
		async () => {
			throw new Unreachable("asleep");
		},
		() => async () => new Response(null, { status: 401 }),
		() => {
			refused++;
		},
	);
	const error = await fetch("/trpc/board").catch((e) => e);
	expect(error).toBeInstanceOf(Unreachable);
	expect(error.message).toContain("Your Mac is away");
	expect(refused).toBe(1);
});

/** A Mac whose channel opens after `opensIn` ms, or never (null), or refuses. */
function reachable(opensIn: number | null, refuses = false) {
	const calls: string[] = [];
	let looks = 0;
	const mac = Object.assign(
		async (input: RequestInfo | URL) => {
			calls.push(`mac ${String(input)}`);
			if (refuses) return new Response(null, { status: 401 });
			return ok("mac");
		},
		{
			reach: async () => {
				looks++;
				if (refuses) throw new Unpaired("no");
				if (opensIn === null) throw new Error("asleep");
				// An open channel is there at once the next time.
				if (looks === 1) await Bun.sleep(opensIn);
			},
		},
	);
	const host = async (input: RequestInfo | URL) => {
		calls.push(`host ${String(input)}`);
		return ok("host");
	};
	return { calls, mac, host, looks: () => looks };
}

test("a Mac that doesn't open in time: the host answers, and the Mac takes over once it's there", async () => {
	const { calls, mac, host, looks } = reachable(2_700);
	const fetch = routedFetch(mac, () => host);
	const started = Date.now();
	expect(await (await fetch("/trpc/board")).text()).toBe("host");
	expect(Date.now() - started).toBeLessThan(2_650);
	// Away: the host answers at once, with no second look while one runs.
	expect(await (await fetch("/trpc/board")).text()).toBe("host");
	expect(looks()).toBe(1);
	await Bun.sleep(300);
	expect(await (await fetch("/trpc/board")).text()).toBe("mac");
	expect(calls).toEqual([
		"host /trpc/board",
		"host /trpc/board",
		"mac /trpc/board",
	]);
});

test("a Mac that can't be reached is never sent the request", async () => {
	const { calls, mac, host } = reachable(null);
	const fetch = routedFetch(mac, () => host);
	expect(await (await fetch("/trpc/reply", { method: "POST" })).text()).toBe(
		"host",
	);
	expect(calls).toEqual(["host /trpc/reply"]);
});

test("a Mac that unpaired this phone answers for itself: the host is not asked", async () => {
	const { calls, mac, host } = reachable(0, true);
	expect((await routedFetch(mac, () => host)("/trpc/board")).status).toBe(401);
	expect(calls).toEqual(["mac /trpc/board"]);
});

test("a read the Mac never answered goes to the host; a reply does not", async () => {
	const asked: string[] = [];
	const fetch = routedFetch(
		async () => {
			throw new Silent("Odin didn't answer. Reconnecting.");
		},
		() => async (input) => {
			asked.push(String(input));
			return ok("host");
		},
	);
	expect(fetch("/trpc/reply", { method: "POST" })).rejects.toThrow(
		"didn't answer",
	);
	expect(await (await fetch("/trpc/board")).text()).toBe("host");
	expect(asked).toEqual(["/trpc/board"]);
});

test("the host is read at each request: another profile's host answers after a switch", async () => {
	let picked = "work";
	const fetch = routedFetch(
		async () => {
			throw new Unreachable("asleep");
		},
		() => async () => ok(picked),
	);
	expect(await (await fetch("/trpc/board")).text()).toBe("work");
	picked = "personal";
	expect(await (await fetch("/trpc/board")).text()).toBe("personal");
});

test("a GET about a session on the host skips the Mac and goes straight there", async () => {
	const { calls, mac, host } = reachable(0);
	const fetch = routedFetch(
		mac,
		() => host,
		undefined,
		(id) => id === "r1",
	);
	const input = encodeURIComponent(JSON.stringify({ json: { paneId: "r1" } }));
	expect(await (await fetch(`/trpc/session?input=${input}`)).text()).toBe(
		"host",
	);
	// A pane the Mac owns still goes to the Mac.
	const other = encodeURIComponent(JSON.stringify({ json: { paneId: "m1" } }));
	expect(await (await fetch(`/trpc/session?input=${other}`)).text()).toBe(
		"mac",
	);
	// A reply still goes to the Mac: its chat adds the dismissals and can
	// resume a session off the board.
	const body = JSON.stringify({ json: { paneId: "r1", text: "hi" } });
	expect(
		await (await fetch("/trpc/reply", { method: "POST", body })).text(),
	).toBe("mac");
	// The board, which has no paneId, goes to the Mac.
	expect(await (await fetch("/trpc/board")).text()).toBe("mac");
	expect(calls).toEqual([
		`host /trpc/session?input=${input}`,
		`mac /trpc/session?input=${other}`,
		"mac /trpc/reply",
		"mac /trpc/board",
	]);
});

test("a cluster: the board lists every host's sessions, and each session's calls go to its host", async () => {
	const superjson = (await import("superjson")).default;
	const { clusterFetch } = await import("./odin-fetch");
	const calls: string[] = [];
	const host =
		(name: string, panes: string[]) => async (input: RequestInfo | URL) => {
			calls.push(`${name} ${String(input)}`);
			const path = String(input);
			if (!path.includes("board")) return ok(name);
			const data = superjson.serialize({
				sessions: panes.map((paneId) => ({ paneId, night: undefined })),
				backlog: [{ id: `${name}-task` }],
			});
			const result = { result: { data } };
			return new Response(
				JSON.stringify(path.includes("batch=1") ? [{}, result] : result),
				{ status: 200 },
			);
		};
	const down = async () => {
		throw new Unreachable("down");
	};
	const fetch = clusterFetch(host("main", ["p1"]), [host("two", ["p2"]), down]);
	const answer = await (await fetch("/trpc/profiles,board?batch=1")).json();
	const board = superjson.deserialize<{
		sessions: { paneId: string }[];
		backlog: { id: string }[];
	}>(answer[1].result.data);
	expect(board.sessions.map((s) => s.paneId)).toEqual(["p1", "p2"]);
	// The backlog is the main host's alone.
	expect(board.backlog).toEqual([{ id: "main-task" }]);
	calls.length = 0;
	const input = encodeURIComponent(JSON.stringify({ json: { paneId: "p2" } }));
	expect(await (await fetch(`/trpc/session?input=${input}`)).text()).toBe(
		"two",
	);
	expect(
		await (
			await fetch("/trpc/reply", {
				method: "POST",
				body: JSON.stringify({ json: { paneId: "p1", text: "hi" } }),
			})
		).text(),
	).toBe("main");
	expect(await (await fetch("/upload?ext=png&pane=p2")).text()).toBe("two");
	expect(await (await fetch("/trpc/add")).text()).toBe("main");
	expect(calls.every((call) => !call.includes("board"))).toBe(true);
});

test("a cluster: a host that doesn't answer has its sessions named as unavailable, one that answers doesn't", async () => {
	const superjson = (await import("superjson")).default;
	const { clusterFetch } = await import("./odin-fetch");
	const host = (name: string, board: object) => async () =>
		new Response(
			JSON.stringify({
				result: {
					data: superjson.serialize({ ...board, via: { host: name } }),
				},
			}),
			{ status: 200 },
		);
	const down = async () => {
		throw new Unreachable("down");
	};
	const far = (paneId: string, remote: string) => ({ paneId, remote });
	const main = host("one", {
		sessions: [{ paneId: "p1" }],
		// p4 was marked Done on host two since: two answers, without it.
		elsewhere: [far("p2", "two"), far("p3", "three"), far("p4", "two")],
	});
	const read = async (others: (typeof main)[]) => {
		const answer = await (
			await clusterFetch(main, others)("/trpc/board")
		).json();
		return superjson.deserialize<{
			sessions: { paneId: string }[];
			elsewhere: { paneId: string }[];
			via: { host: string };
		}>(answer.result.data);
	};
	const some = await read([
		host("two", { sessions: [{ paneId: "p2" }] }),
		down,
	]);
	expect(some.sessions.map((s) => s.paneId)).toEqual(["p1", "p2"]);
	expect(some.elsewhere.map((s) => s.paneId)).toEqual(["p3"]);
	expect(some.via.host).toBe("one, two");
	// A host with no sessions left answers too: nothing of it is unavailable.
	const empty = await read([host("two", { sessions: [] })]);
	expect(empty.elsewhere.map((s) => s.paneId)).toEqual(["p3"]);
	const none = await read([down]);
	expect(none.elsewhere.map((s) => s.paneId)).toEqual(["p2", "p3", "p4"]);
	expect(none.via.host).toBe("one");
});

test("a cluster: a session whose host the board named goes straight there, with no board asked first", async () => {
	const { clusterFetch } = await import("./odin-fetch");
	const calls: string[] = [];
	const host = (name: string) => async (input: RequestInfo | URL) => {
		calls.push(`${name} ${String(input).split("?")[0]}`);
		return ok(name);
	};
	const main = host("main");
	const two = host("two");
	// A host that is down answers nothing for seconds: nobody waits for it.
	const down = () => new Promise<Response>(() => {});
	const fetch = clusterFetch(main, [two, down], (paneId) =>
		paneId === "p1" ? main : paneId === "p2" ? two : undefined,
	);
	const session = (paneId: string) =>
		`/trpc/session?input=${encodeURIComponent(JSON.stringify({ json: { paneId } }))}`;
	expect(await (await fetch(session("p1"))).text()).toBe("main");
	expect(await (await fetch(session("p2"))).text()).toBe("two");
	expect(calls).toEqual(["main /trpc/session", "two /trpc/session"]);
});

test("a cluster: with the main host down, the board comes from one that answers", async () => {
	const superjson = (await import("superjson")).default;
	const { clusterFetch } = await import("./odin-fetch");
	const down = async () => {
		throw new Unreachable("The connection closed");
	};
	const refuses = async () => new Response(null, { status: 401 });
	const two = async (input: RequestInfo | URL) => {
		const board = {
			result: {
				data: superjson.serialize({
					sessions: [{ paneId: "p2" }],
					elsewhere: [{ paneId: "p1", remote: "one" }],
					via: { host: "two" },
				}),
			},
		};
		return new Response(
			JSON.stringify(
				String(input).includes("batch=1") ? [{ result: {} }, board] : board,
			),
		);
	};
	for (const main of [down, refuses]) {
		const fetch = clusterFetch(main, [down, two]);
		const answer = await (await fetch("/trpc/profiles,board?batch=1")).json();
		const board = superjson.deserialize<{
			sessions: { paneId: string }[];
			elsewhere: { paneId: string }[];
			via: { host: string };
		}>(answer[1].result.data);
		expect(board.sessions.map((s) => s.paneId)).toEqual(["p2"]);
		expect(board.elsewhere.map((s) => s.paneId)).toEqual(["p1"]);
		expect(board.via.host).toBe("two");
		// A change is the main host's alone: never made on another by surprise.
		const add = await fetch("/trpc/add", { method: "POST", body: "{}" }).catch(
			(e) => e,
		);
		expect(add instanceof Unreachable || add.status === 401).toBe(true);
	}
	expect(clusterFetch(down, [down])("/trpc/board")).rejects.toThrow(
		"The connection closed",
	);
});

test("a read whose connection closed under it is asked again, of the host when the Mac is gone; a reply is not", async () => {
	const { Closed } = await import("./odin-fetch");
	for (const macBack of [true, false]) {
		const calls: string[] = [];
		let closed = false;
		const mac = Object.assign(
			async (input: RequestInfo | URL) => {
				calls.push(`mac ${String(input)}`);
				if (closed) return ok("mac");
				closed = true;
				throw new Closed("The connection closed");
			},
			{
				reach: async () => {
					if (closed && !macBack) throw new Error("asleep");
				},
			},
		);
		const fetch = routedFetch(mac, () => async () => ok("host"));
		expect(await (await fetch("/trpc/board")).text()).toBe(
			macBack ? "mac" : "host",
		);
		closed = false;
		calls.length = 0;
		if (!macBack) continue;
		expect(
			fetch("/trpc/reply", { method: "POST", body: "{}" }),
		).rejects.toThrow("The connection closed");
		await Bun.sleep(0);
		expect(calls).toEqual(["mac /trpc/reply"]);
	}
});

test("nobody to ask: the error says who is away, not how the socket ended", async () => {
	const gone = async () => {
		throw new Unreachable("The connection closed");
	};
	expect(routedFetch(gone, () => null)("/trpc/board")).rejects.toThrow(
		"Can't reach your Mac",
	);
	expect(routedFetch(gone, () => gone)("/trpc/board")).rejects.toThrow(
		"the remote host isn't answering",
	);
});
