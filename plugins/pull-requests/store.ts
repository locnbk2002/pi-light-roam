// What the plugin keeps: which pull requests wake which session, and which account a repository is asked as. No content of
// a pull request and no sign-in.
import {
	arr,
	bool,
	eq,
	type FacetHost,
	int,
	json,
	method,
	nul,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	query,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { News } from "./contract.ts";
import { pullRequestsPlugin } from "./plugin.ts";

const WHERE = { session: SessionId, host: str(), repo: str(), number: int() };

/** As a column of a table, which takes no limits. */
const Machine = str<MachineId>();

/** A pull request that wakes a session, and what the session was told. */
const WATCH = {
	...WHERE,
	machine: Machine,
	/** Who turned it on: it ends when they may no longer. */
	person: PersonId,
	/** The time of the newest comment when it began, in ms: older ones are no news. */
	since: int(),
	/** How often it woke the agent. */
	wakes: int(),
	/** The account it looks as. */
	login: str(),
	/** Another one each time it is turned on, so a look that began before changes nothing after. */
	turn: str(),
};
const SEEN = arr(str());
/** The message that is being sent; kept until the session has it, so that a failure neither loses nor repeats it. */
const PENDING = union([obj({ text: str(), title: str(), url: str(), news: arr(News) }), nul()]);

export const Watch = obj({ ...WATCH, seen: SEEN, pending: PENDING });
export type Watch = Static<typeof Watch>;

const Where = obj(WHERE);
export type Where = Static<typeof Where>;

const Watches = pullRequestsPlugin.table("watches", {
	version: 1,
	columns: { ...WATCH, seen: json(SEEN, { version: 1 }), pending: json(PENDING, { version: 1 }) },
	key: ["session", "host", "repo", "number"],
	indexes: { by_session: ["session"] },
});

const CHOICE = { machine: Machine, host: str(), repo: str() };

const Choices = pullRequestsPlugin.table("accounts", {
	version: 1,
	columns: { ...CHOICE, login: str() },
	key: ["machine", "host", "repo"],
});

/** The most watches there can be. */
export const WATCHES_MAX = 200;

/** Every read and write of the tables. Server code of this plugin only: it checks no caller. */
export const Store = pullRequestsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		watches: method(obj({}), arr(Watch)),
		watch: method(Where, union([Watch, nul()])),
		/** Begins one, or begins it anew; false: there are too many. */
		keep: method(Watch, bool()),
		/** Writes how far a watch is; false: it was turned off or on meanwhile, and nothing is written. */
		heard: method(Watch, bool()),
		/** Ends one; with `turn` only if it was not turned on anew. */
		drop: method(obj({ ...WHERE, turn: opt(str()) })),
		forget: method(obj({ session: SessionId })),
		login: method(obj(CHOICE), union([str(), nul()])),
		use: method(obj({ ...CHOICE, login: str() })),
	},
});

/** Serves `Store` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Store, (_params, self) => {
		const watches = self.table(Watches);
		const choices = self.table(Choices);
		const keyOf = ({ session, host, repo, number }: Where) => ({ session, host, repo, number });
		return {
			watches: (_args, ctx) =>
				self.tx(async (tx) => [...(await tx.page(watches, query(Watches), WATCHES_MAX)).items], ctx),
			watch: (where, ctx) => self.tx(async (tx) => (await tx.get(watches, keyOf(where))) ?? null, ctx),
			keep: (watch, ctx) =>
				self.tx(async (tx) => {
					const more = (await tx.get(watches, keyOf(watch))) === undefined;
					if (more && (await tx.page(watches, query(Watches), WATCHES_MAX)).items.length >= WATCHES_MAX) return false;
					tx.put(watches, watch);
					return true;
				}, ctx),
			heard: (watch, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(watches, keyOf(watch)))?.turn !== watch.turn) return false;
					tx.put(watches, watch);
					return true;
				}, ctx),
			drop: (where, ctx) =>
				self.tx(async (tx) => {
					const { turn } = where;
					if (turn === undefined || (await tx.get(watches, keyOf(where)))?.turn === turn)
						tx.delete(watches, keyOf(where));
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					const own = query(Watches).where((row) => eq(row.session, session));
					for (const row of (await tx.page(watches, own, WATCHES_MAX)).items) tx.delete(watches, keyOf(row));
					return null;
				}, ctx),
			login: (choice, ctx) => self.tx(async (tx) => (await tx.get(choices, choice))?.login ?? null, ctx),
			use: (choice, ctx) =>
				self.tx(async (tx) => {
					tx.put(choices, choice);
					return null;
				}, ctx),
		};
	});
}
