// The pull requests on the server: who may look and act, with which account, and the watches.
//
// A person present in the session may ask, with Use of the machine: what is read and done here, they could read and do in
// a terminal there. Each call checks that anew. With Read alone nothing shows, because the accounts see more than the
// session's folders. The inbox is the owner's.

import { randomUUID } from "node:crypto";
import {
	type AdmitSelf,
	allow,
	type Caller,
	checkValue,
	contribute,
	type Ctx,
	defineFacet,
	deny,
	type FolderPath,
	forbidden,
	isChordError,
	type MessageData,
	MessageSchema,
	type PersonId,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { LocationInput } from "@earendil-works/pi-roam/v1/harness";
import {
	admitOwner,
	callerKey,
	callerOfPrincipal,
	type ExecutionEnv,
	givesTo,
	OneThing,
	placedFolder,
	ServerRuntime,
	SessionAccess,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineKeep, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { foldersNow, PlaceFoldersOf, placeReachNow } from "@earendil-works/pi-roam/v1/server/files";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { accountsOn } from "./accounts.ts";
import { Api, HostError, record, told } from "./api.ts";
import {
	type Account,
	type Found,
	Inbox,
	type Places,
	PullRequests,
	type Ref,
	type Review,
	type Summary,
	type Waiting,
} from "./contract.ts";
import { github } from "./github.ts";
import { gitlab } from "./gitlab.ts";
import type { Adapter } from "./host.ts";
import { LOG_BYTES, plainLog } from "./log.ts";
import { messages } from "./messages.ts";
import { startOf } from "./news.ts";
import { pullRequestsPlugin } from "./plugin.ts";
import { type Checkout, checkoutIn, type Place, repositoriesIn, resolved } from "./repository.ts";
import { Machine, refusal } from "./run.ts";
import { serveStore, Store } from "./store.ts";
import { WAKES_MAX, watchAll, whereOf } from "./watch.ts";

const ADAPTERS: Readonly<Record<Account["provider"], Adapter>> = { github, gitlab };

/** The most remotes of a repository that are asked. */
const REMOTES_MAX = 4;

/** How long what the programs say about their accounts is believed, in ms. */
const KNOWN_MS = 5 * 60_000;

export default defineFacet((host, facet) => {
	serveStore(host);
	facet.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(Store, {})).forget({ session }, ctx);
	});

	host.serve(
		PullRequests,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const things = self.get(Things, {});
			const store = self.get(Store, {});
			const keep = self.registry(MachineConnections);
			const on = (machine: MachineId, ctx: Ctx) =>
				deskFor({ things, store, keep: keep.value, session, caller }, machine, ctx);
			return {
				repositories: async ({ at }, ctx) => (await on(at.machine, ctx)).repositories(at, ctx),
				find: async ({ at }, ctx) => {
					const desk = await on(at.machine, ctx);
					return desk.find(await desk.checkout(at, ctx), ctx);
				},
				read: async ({ machine, ref }, ctx) => {
					const desk = await on(machine, ctx);
					const { whole, login, logins } = await desk.read(ref, ctx);
					const watch = await store.watch(whereOf(session, ref), ctx);
					const watching = watch === null ? "off" : watch.wakes < WAKES_MAX ? "on" : "stopped";
					return { details: whole.details, login, logins, watching };
				},
				act: async ({ machine, ref, login, action }, ctx) => {
					const desk = await on(machine, ctx);
					await desk.write({ ...ref, login }, ctx, (adapter, api) => adapter.act(api, ref, action));
					return null;
				},
				places: async ({ at }, ctx) => {
					const desk = await on(at.machine, ctx);
					return desk.places(await desk.checkout(at, ctx), ctx);
				},
				list: async ({ machine, host, repo, which }, ctx) =>
					(await on(machine, ctx)).as({ host, repo }, ctx, async (adapter, api) => ({
						...(await adapter.list(api, repo, which)),
						login: api.account.login,
					})),
				files: async ({ machine, ref }, ctx) =>
					(await on(machine, ctx)).as({ host: ref.host, repo: ref.repo }, ctx, (adapter, api) => adapter.files(api, ref)),
				review: async ({ machine, ref, login, review }, ctx) =>
					(await on(machine, ctx)).review({ ...ref, login }, review, ctx),
				runs: async ({ machine, host, repo, of }, ctx) =>
					(await on(machine, ctx)).as({ host, repo }, ctx, async (adapter, api) => ({
						...(await adapter.runs(api, repo, of)),
						login: api.account.login,
					})),
				jobs: async ({ machine, host, repo, run }, ctx) =>
					(await on(machine, ctx)).as({ host, repo }, ctx, (adapter, api) => adapter.jobs(api, repo, run)),
				log: async ({ machine, host, repo, job }, ctx) => {
					const desk = await on(machine, ctx);
					const raw = await desk.as({ host, repo }, ctx, (adapter, api) => adapter.log(api, repo, job, LOG_BYTES + 1));
					const cut = Buffer.byteLength(raw) > LOG_BYTES;
					// The first line of an end is half a one.
					return { text: plainLog(cut ? raw.slice(raw.indexOf("\n") + 1) : raw), cut };
				},
				control: async ({ machine, host, repo, login, action }, ctx) => {
					await (await on(machine, ctx)).write({ host, repo, login }, ctx, (adapter, api) => adapter.control(api, repo, action));
					return null;
				},
				create: async ({ at, host, login, source, branch, ...request }, ctx) => {
					const desk = await on(at.machine, ctx);
					if ((await desk.checkout(at, ctx))?.branch !== branch) throw refusal(messages.message("otherBranch", branch));
					const number = await desk.write({ host, repo: source, login }, ctx, (adapter, api) =>
						adapter.create(api, { ...request, source, branch }),
					);
					if (number === 0) throw refusal(messages.message("hostSays", host, ""));
					return { host, repo: request.repo, number };
				},
				use: async ({ machine, host, repo, login }, ctx) => {
					const desk = await on(machine, ctx);
					const logins = (await desk.accounts(ctx)).filter((each) => each.host === host).map((each) => each.login);
					if (!logins.includes(login)) throw refusal(messages.message("signedOut", host));
					await store.use({ machine, host, repo, login }, ctx);
					return null;
				},
				watch: async ({ machine, ref, login, on: wanted }, ctx) => {
					const desk = await on(machine, ctx);
					const where = whereOf(session, ref);
					if (!wanted) {
						await store.drop(where, ctx);
						return null;
					}
					if (caller.kind !== "person" || !(await maySend(session, caller, ctx)))
						throw forbidden("pull-requests: may not send to this session", { message: messages.message("mayNotSend") });
					const { whole } = await desk.read({ ...ref, login }, ctx);
					if (whole.details.summary.state !== "open") throw refusal(messages.message("notOpen"));
					const start = { ...startOf(whole.details), login, wakes: 0, turn: randomUUID(), pending: null };
					if (!(await store.keep({ ...where, machine, person: caller.person, ...start }, ctx)))
						throw refusal(messages.message("tooManyWatches"));
					return null;
				},
			};
		},
		{ admit },
	);

	host.serve(
		Inbox,
		(_params, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const keep = self.registry(MachineConnections);
			return {
				list: (_args, ctx) =>
					runtime.value.host.root(async (root) => {
						const things = await root.get(Things, {});
						const store = await root.get(Store, {});
						const device = (await root.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
						const env = await envOf(things, keep.value, await things.pi({}, root), device, root);
						const desk = new Desk(env, device, await Machine.of(env, [], root), store);
						const accounts = await desk.accounts(root);
						return { accounts: await Promise.all(accounts.map((account) => desk.waiting(account, root))) };
					}, ctx),
			};
		},
		{ admit: admitOwner },
	);

	contribute(host, pullRequestsPlugin.id("watcher"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const keep = self.registry(MachineConnections);
		self.onLive(async (ctx) => {
			try {
				await watchAll(
					runtime.value.host,
					{
						may: async ({ session, machine, person }, root) => {
							const caller: PersonCaller = { kind: "person", person };
							if (!(await maySend(session, caller, root))) return false;
							const reach = await placeReachNow(await root.get(Things, {}), { workspace: session, machine }, caller, root);
							return reach.kind !== "none" && reach.kind !== "read";
						},
						read: async (watch, root) => {
							const [things, store] = [await root.get(Things, {}), await root.get(Store, {})];
							const caller: PersonCaller = { kind: "person", person: watch.person };
							const asking = { things, store, keep: keep.value, session: watch.session, caller };
							return (await (await deskFor(asking, watch.machine, root)).read(watch, root)).whole;
						},
					},
					ctx,
				);
			} catch (error) {
				if (ctx.abortSignal?.aborted !== true) throw error;
			}
		});
	});
});

type PersonCaller = { readonly kind: "person"; readonly person: PersonId };

const PRESENT = allow({});
const NOT_PRESENT = deny("pull-requests: not present in this session", messages.message("notPresent"));

/** Lets in a person present in the session. Agents use `gh` and `glab` themselves. */
function admit({ session }: { readonly session: SessionId }, principal: PiRoamPrincipal, self: AdmitSelf) {
	const here = givesTo(self, session, callerOfPrincipal(principal));
	return self.derive([here], ([given]) =>
		principal.kind === "person" && Object.hasOwn(given, session) ? PRESENT : NOT_PRESENT,
	);
}

/** Whether `caller` may write to the session's agent now. */
async function maySend(session: SessionId, caller: PersonCaller, ctx: Ctx): Promise<boolean> {
	const access = await ctx.get(SessionAccess, { session, callerKey: callerKey({ ...caller, name: "" }) });
	try {
		const answer = await until(access.answer, (value) => value !== undefined, ctx);
		return answer?.ticks.includes("send") === true;
	} finally {
		access.release();
	}
}

type Asking = {
	readonly things: Reference<typeof Things>;
	readonly store: Reference<typeof Store>;
	readonly keep: MachineKeep;
	readonly session: SessionId;
	readonly caller: Caller;
};

/** The programs of `machine` for the caller; refused before it is reached without Use of it here. */
async function deskFor({ things, store, keep, session, caller }: Asking, machine: MachineId, ctx: Ctx): Promise<Desk> {
	const reach = await placeReachNow(things, { workspace: session, machine }, caller, ctx);
	if (reach.kind === "none") throw forbidden(reach.denial.text, { message: reach.denial.message });
	if (reach.kind === "read")
		throw forbidden("pull-requests: needs Use of the machine", { message: messages.message("needsUse") });
	const env = await envOf(things, keep, session, machine, ctx);
	const place = await ctx.get(PlaceFoldersOf, { workspace: session, machine });
	try {
		return new Desk(env, machine, await Machine.of(env, await foldersNow(place, ctx), ctx), store);
	} finally {
		place.release();
	}
}

async function envOf(
	things: Reference<typeof Things>,
	keep: MachineKeep,
	workspace: WorkspaceId,
	machine: MachineId,
	ctx: Ctx,
): Promise<ExecutionEnv> {
	const at = await reachMachine(things, keep, workspace, machine, ctx).catch((_error: unknown) => {
		ctx.abortSignal?.throwIfAborted();
		return undefined;
	});
	if (at === undefined) throw refusal(messages.message("unreachable"));
	return at.env;
}

/** What was found out and holds for a while, by what it is about. Only what worked is kept. */
class Known<T> {
	readonly #values = new Map<string, { readonly value: Promise<T>; readonly until: number }>();

	get(key: string, find: () => Promise<T>): Promise<T> {
		const now = Date.now();
		for (const [old, { until }] of this.#values) if (until <= now) this.#values.delete(old);
		const known = this.#values.get(key);
		if (known !== undefined) return known.value;
		const value = find();
		this.#values.set(key, { value, until: now + KNOWN_MS });
		value.catch(() => this.forget(key));
		return value;
	}

	forget(key: string): void {
		this.#values.delete(key);
	}
}

const signedIn = new Known<readonly Account[]>();
const best = new Known<string>();

/** A repository on a host; `login`: as that account or not at all. */
type On = { readonly host: string; readonly repo: string; readonly login?: string };

/** One machine's accounts at work, for one call. */
class Desk {
	readonly #env: ExecutionEnv;
	readonly #id: MachineId;
	readonly #machine: Machine;
	readonly #store: Reference<typeof Store>;

	constructor(env: ExecutionEnv, id: MachineId, machine: Machine, store: Reference<typeof Store>) {
		this.#env = env;
		this.#id = id;
		this.#machine = machine;
		this.#store = store;
	}

	accounts(ctx: Ctx): Promise<readonly Account[]> {
		return signedIn.get(this.#id, () => accountsOn(this.#machine, ctx));
	}

	/** The repository that holds the folder `at`. */
	async checkout(at: LocationInput, ctx: Ctx): Promise<Checkout | undefined> {
		return checkoutIn(this.#machine, await this.#folder(at, ctx), ctx);
	}

	async repositories(at: LocationInput, ctx: Ctx) {
		return repositoriesIn(this.#machine, await this.#folder(at, ctx), ctx);
	}

	async #folder({ folder }: LocationInput, ctx: Ctx): Promise<FolderPath> {
		const placed = await placedFolder(this.#env, folder, ctx);
		if (!placed.ok) throw refusal(messages.message("noFolder", folder));
		return placed.value;
	}

	/** Runs `work` with the account for `on`; a host's refusal comes in words for the person. */
	async as<T>(on: On, ctx: Ctx, work: (adapter: Adapter, api: Api) => Promise<T>): Promise<T> {
		const { api } = await this.#apiFor(on, ctx);
		try {
			return await work(ADAPTERS[api.account.provider], api);
		} catch (error) {
			throw told(error, api.account);
		}
	}

	async read(ref: Ref & On, ctx: Ctx) {
		const { api, logins } = await this.#apiFor(ref, ctx);
		const at = { host: ref.host, repo: ref.repo, number: ref.number };
		const whole = await this.as({ ...at, login: api.account.login }, ctx, (adapter, api) => adapter.read(api, at));
		return { whole, login: api.account.login, logins };
	}

	/** Sends a review; `why` says what stopped it after a part was sent. */
	async review(ref: Ref & On & { readonly login: string }, review: Review, ctx: Ctx) {
		const answer = await this.write(ref, ctx, (adapter, api) => adapter.review(api, ref, review));
		const { failure, unsure = false, ...sent } = answer;
		return { ...sent, unsure, ...(failure === undefined ? {} : { why: wordsOf(told(failure, ref)) }) };
	}

	/**
	 * As `as`, for what changes something: `glab` has one account for a host and can't be told which, so it is asked who it
	 * is now. What was known of it may be minutes old.
	 */
	async write<T>(on: On & { readonly login: string }, ctx: Ctx, work: (adapter: Adapter, api: Api) => Promise<T>): Promise<T> {
		return this.as(on, ctx, async (adapter, api) => {
			const { provider, host, login } = api.account;
			if (provider === "gitlab" && record(await api.rest("GET", "user")).username !== login) {
				signedIn.forget(this.#id);
				throw refusal(messages.message("otherAccount", host, login));
			}
			return work(adapter, api);
		});
	}

	async #apiFor({ host, repo, login: wanted }: On, ctx: Ctx): Promise<{ readonly api: Api; readonly logins: string[] }> {
		const here = (await this.accounts(ctx)).filter((account) => account.host === host);
		const [first] = here;
		if (first === undefined) {
			// They may have signed in since.
			signedIn.forget(this.#id);
			throw refusal(messages.message("signedOut", host));
		}
		const login = wanted ?? (here.length === 1 ? first.login : await this.#loginFor(here, repo, ctx));
		const account = here.find((each) => each.login === login);
		if (account === undefined) throw refusal(messages.message("signedOut", host));
		return { api: new Api(this.#machine, account, ctx), logins: here.map((each) => each.login) };
	}

	/** Of several accounts on a host, the one chosen for `repo`, or the one with the most rights there. */
	async #loginFor(here: readonly Account[], repo: string, ctx: Ctx): Promise<string> {
		const { host } = here[0]!;
		const chosen = await this.#store.login({ machine: this.#id, host, repo }, ctx);
		if (chosen !== null && here.some(({ login }) => login === chosen)) return chosen;
		const key = [this.#id, host, repo, ...here.map(({ login }) => login)].join("\n");
		let sure = true;
		const login = await best.get(key, async () => {
			const ranks = await Promise.all(
				here.map(async (account) => {
					const api = new Api(this.#machine, account, ctx);
					return ADAPTERS[account.provider].rank(api, repo).catch((error: unknown) => {
						if (!(error instanceof HostError)) throw error;
						// Anything but a clear no may be otherwise in a moment.
						if (error.status !== 404) sure = false;
						return 0;
					});
				}),
			);
			const most = Math.max(...ranks);
			// Somebody may be given the right to see it any time.
			if (most === 0) sure = false;
			// The first of equals: the one `gh` uses itself.
			return here[ranks.indexOf(most)]!.login;
		});
		if (!sure) best.forget(key);
		return login;
	}

	/** The remotes of `checkout`, and those of them on a host that is signed in to. */
	async #remotes(checkout: Checkout, ctx: Ctx) {
		const accounts = await this.accounts(ctx);
		const known = (host: string) => accounts.some((account) => account.host === host);
		const places = await Promise.all(
			checkout.remotes.slice(0, REMOTES_MAX).map((place) => resolved(this.#machine, place, known, ctx)),
		);
		const own = places.filter(({ host }) => known(host));
		// They may have signed in since.
		if (own.length === 0) signedIn.forget(this.#id);
		return { accounts, places, own, hosts: [...new Set(places.map(({ host }) => host))] };
	}

	async places(checkout: Checkout | undefined, ctx: Ctx): Promise<Places> {
		if (checkout === undefined) return { kind: "noRepository" };
		const { accounts, own, hosts } = await this.#remotes(checkout, ctx);
		if (own.length === 0) return { kind: "noHost", hosts };
		const provider = (host: string) => accounts.find((account) => account.host === host)!.provider;
		return {
			kind: "ready",
			branch: checkout.branch,
			places: own.map(({ host, repo }) => ({ host, repo, provider: provider(host) })),
		};
	}

	/** What is known of the branch of `checkout` on the hosts of its remotes. */
	async find(checkout: Checkout | undefined, ctx: Ctx): Promise<Found> {
		if (checkout === undefined) return { kind: "noRepository" };
		const { branch, head, subject, follows } = checkout;
		if (branch === "") return { kind: "detached" };
		const { places, own, hosts } = await this.#remotes(checkout, ctx);
		if (own.length === 0) return { kind: "noHost", hosts };
		const problems: { repo: string; why: MessageData }[] = [];
		const asked = await Promise.all(
			own.map(async (place) => {
				const heads = new Set(own.filter(({ host }) => host === place.host).map(({ repo }) => repo.toLowerCase()));
				try {
					return await this.as(place, ctx, async (adapter, api) => {
						const found = await adapter.find(api, place.repo, branch, heads);
						return { ...found, place, provider: api.account.provider, login: api.account.login };
					});
				} catch (error) {
					ctx.abortSignal?.throwIfAborted();
					problems.push({ repo: `${place.host}/${place.repo}`, why: wordsOf(error) });
					return undefined;
				}
			}),
		);
		const found = asked.filter((each) => each !== undefined);
		const named = await this.#named(own, places[0], follows, ctx);
		const requests = new Map<string, Summary>();
		for (const each of [...named, ...found.flatMap((each) => each.requests)]) requests.set(each.url, each);
		const there = found.filter((each) => each.pushed !== undefined);
		const pushed = there.find((each) => each.targets.length > 0);
		const targets = (pushed?.targets ?? []).filter(
			// A branch is no change to itself.
			({ repo, base }) => base !== "" && !(base === branch && repo.toLowerCase() === pushed!.place.repo.toLowerCase()),
		);
		return {
			kind: "ready",
			branch,
			requests: [...requests.values()].sort(byState),
			...(pushed === undefined || targets.length === 0
				? { without: pushed !== undefined ? "isBase" : there.length > 0 ? "archived" : "notPushed" }
				: {
						create: {
							source: pushed.place.repo,
							login: pushed.login,
							targets: targets.map((target) => ({ ...target, host: pushed.place.host, provider: pushed.provider })),
							title: subject.slice(0, 255),
							differs: pushed.pushed !== head,
						},
					}),
			problems,
		};
	}

	/** The one that the branch was checked out from by its number, as `gh pr checkout` does for a fork. */
	async #named(own: readonly Place[], first: Place | undefined, follows: string, ctx: Ctx): Promise<Summary[]> {
		const number = Number(/^refs\/(?:pull|merge-requests)\/(\d{1,9})\/head$/.exec(follows)?.[1] ?? 0);
		if (first === undefined || number === 0 || !own.includes(first)) return [];
		try {
			return [(await this.read({ host: first.host, repo: first.repo, number }, ctx)).whole.details.summary];
		} catch {
			ctx.abortSignal?.throwIfAborted();
			return [];
		}
	}

	async waiting(account: Account, ctx: Ctx): Promise<Waiting> {
		const api = new Api(this.#machine, account, ctx);
		try {
			return { account, ...(await ADAPTERS[account.provider].waiting(api)) };
		} catch (error) {
			ctx.abortSignal?.throwIfAborted();
			return { account, mine: [], review: [], cut: false, why: wordsOf(told(error, account)) };
		}
	}
}

/** Open before the rest, then the one changed last. */
function byState(one: Summary, other: Summary): number {
	return Number(other.state === "open") - Number(one.state === "open") || other.updatedAt - one.updatedAt;
}

/** What a person is told of `error`, for an answer that holds others too. */
function wordsOf(error: unknown): MessageData {
	const said = isChordError(error) ? record(error.details).message : undefined;
	if (checkValue(MessageSchema, said) === undefined) return said as MessageData;
	return messages.message("failed", error instanceof Error ? error.message : String(error));
}
