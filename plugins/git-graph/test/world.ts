// A real Pi Roam with the plugin, and sessions in folders of its device, for the server's and the page's tests.
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, type TestServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";

export const ROOT = fileURLToPath(new URL("../", import.meta.url));

type OnServer = Pick<TestServer, "host">;

/** This device, the machine the tests' sessions work on. */
export async function thisDevice(server: OnServer): Promise<MachineId> {
	const things = await thingsStore(server.host, context);
	const found = (await things.placesIn(things.pi, context)).find(({ kind }) => kind === ThisDevice.name);
	if (found === undefined) throw new Error("the test server has no device");
	return found.thing as MachineId;
}

/** A new session the owner made, its conversation in `folder`, its agent on `model` (none without), in `within` or Pi. */
export async function sessionIn(
	server: OnServer,
	folder: string,
	model: ModelChoice | null = null,
	within?: WorkspaceId,
): Promise<{ readonly workspace: WorkspaceId; readonly session: SessionId }> {
	const machine = await thisDevice(server);
	const by = await owner(server, context);
	return server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const { workspace } = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace: within ?? (await things.pi({}, ctx)),
				name: "Work",
				input: { model, location: { kind: "folder", location: { machine, folder } } },
				by: { kind: "person", person: by.person },
			},
			ctx,
		);
		return { workspace, session: sessionOf(workspace) };
	}, context);
}
