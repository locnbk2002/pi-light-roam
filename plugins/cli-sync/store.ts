// The pairs: which CLI session is which Roam session. A row outlives the Roam session it names (`gone`), so a session
// the user removed for good doesn't come back at the next change of its CLI file; it holds ids and a path, no content.
import {
	bool,
	eq,
	type FacetHost,
	int,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	query,
	SessionId,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { cliSyncPlugin } from "./plugin.ts";

const COLUMNS = {
	/** The CLI session's id. */
	cli: str(),
	session: SessionId,
	file: str(),
	/** The file's size when both sides were in step last; 0: never. */
	size: int(),
	/** The name both sides had last. */
	name: str(),
	gone: bool(),
};

export const Pair = obj(COLUMNS);
export type Pair = Static<typeof Pair>;

const Pairs = cliSyncPlugin.table("pairs", {
	version: 1,
	columns: COLUMNS,
	key: ["cli"],
	indexes: { by_session: ["session"] },
});

/** The projects the plugin made, by the CLI folder whose sessions they hold. */
const Groups = cliSyncPlugin.table("groups", {
	version: 1,
	columns: { folder: str(), project: WorkspaceId },
	key: ["folder"],
	indexes: { by_project: ["project"] },
});

/** The imported sessions the plugin put into their place once: from then on they stay where people move them. */
const Placed = cliSyncPlugin.table("placed", { version: 1, columns: { session: SessionId }, key: ["session"] });

/** The pairs and every write of them. Server code of this plugin only: it checks no caller. */
export const PairStore = cliSyncPlugin.local("pair-store", {
	version: 1,
	params: {},
	members: {
		byCli: method(obj({ cli: str() }), union([Pair, nul()])),
		bySession: method(obj({ session: SessionId }), union([Pair, nul()])),
		/** Adds a pair unless its CLI session or its Roam session has one; answers the one there is. */
		add: method(Pair, Pair),
		synced: method(obj({ session: SessionId, size: int({ min: 0 }), name: str() })),
		removed: method(obj({ session: SessionId })),
		/** The project made for `folder`, there still or not; `null`: none was. */
		groupOf: method(obj({ folder: str() }), union([WorkspaceId, nul()])),
		grouped: method(obj({ folder: str(), project: WorkspaceId })),
		isGroup: method(obj({ project: WorkspaceId }), bool()),
		isPlaced: method(obj({ session: SessionId }), bool()),
		placed: method(obj({ session: SessionId })),
	},
});

/** Serves `PairStore` on `host`. */
export function servePairStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(PairStore, (_params, self) => {
		const pairs = self.table(Pairs);
		const groups = self.table(Groups);
		const placed = self.table(Placed);
		const ofSession = (session: SessionId) => query(Pairs).where((row) => eq(row.session, session));
		return {
			byCli: ({ cli }, ctx) => self.tx(async (tx) => (await tx.get(pairs, { cli })) ?? null, ctx),
			bySession: ({ session }, ctx) =>
				self.tx(async (tx) => (await tx.page(pairs, ofSession(session), 1)).items[0] ?? null, ctx),
			add: (pair, ctx) =>
				self.tx(async (tx) => {
					const there =
						(await tx.get(pairs, { cli: pair.cli })) ??
						(await tx.page(pairs, ofSession(pair.session), 1)).items[0];
					if (there !== undefined) return there;
					tx.put(pairs, pair);
					return pair;
				}, ctx),
			synced: ({ session, size, name }, ctx) =>
				self.tx(async (tx) => {
					const pair = (await tx.page(pairs, ofSession(session), 1)).items[0];
					if (pair !== undefined && (pair.size !== size || pair.name !== name)) {
						tx.put(pairs, { ...pair, size, name });
					}
					return null;
				}, ctx),
			removed: ({ session }, ctx) =>
				self.tx(async (tx) => {
					const pair = (await tx.page(pairs, ofSession(session), 1)).items[0];
					if (pair !== undefined) tx.put(pairs, { ...pair, gone: true });
					return null;
				}, ctx),
			groupOf: ({ folder }, ctx) => self.tx(async (tx) => (await tx.get(groups, { folder }))?.project ?? null, ctx),
			grouped: (group, ctx) =>
				self.tx(async (tx) => {
					tx.put(groups, group);
					return null;
				}, ctx),
			isGroup: ({ project }, ctx) =>
				self.tx(async (tx) => {
					const made = await tx.page(groups, query(Groups).where((row) => eq(row.project, project)), 1);
					return made.items.length > 0;
				}, ctx),
			isPlaced: (key, ctx) => self.tx(async (tx) => (await tx.get(placed, key)) !== undefined, ctx),
			placed: (key, ctx) =>
				self.tx(async (tx) => {
					tx.put(placed, key);
					return null;
				}, ctx),
		};
	});
}
