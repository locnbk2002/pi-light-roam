// The model list's Settings part, where each change is saved at once, and its make form ("Override here"), which starts
// from the list it overrides and saves when it is made.

import type { ThingId } from "@earendil-works/pi-roam/v1";
import {
	type MakeProps,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useOverriddenStart,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { ModelListKind, type ModelListValue, NO_LIST } from "./contract.ts";
import { ModelListRows } from "./editor.tsx";

/** What the Settings part reads. */
export const LIST_READ = ["models", "roles"] as const;

/** The Settings part: changed with Edit where the list lives, else shown. */
export function ModelListSettings({
	held,
	readOnly,
	workspace,
}: ThingSettingsProps<typeof ModelListKind, typeof LIST_READ>) {
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const { models, roles } = held.data;
	return (
		<ModelListRows
			workspace={workspace}
			value={{ models, roles }}
			pending={action.pending}
			error={action.error}
			onModels={edit && ((to) => void action.run((ctx) => edit.setModels({ from: models, to }, ctx)))}
			onRoles={edit && ((to) => void action.run((ctx) => edit.setRoles({ from: roles, to }, ctx)))}
		/>
	);
}

type Make = MakeProps<ModelListValue>;

/** The make form: from the list it overrides, else empty. */
export function ModelListMake({ overrides, ...props }: Make) {
	return overrides === undefined ? (
		<MakeForm {...props} start={NO_LIST} />
	) : (
		<FromList {...props} list={overrides} />
	);
}

/** The make form starting from `list`'s value. */
function FromList({ list, ...props }: Make & { readonly list: ThingId }) {
	const { start } = useOverriddenStart(
		ModelListKind,
		props.workspace,
		list,
		LIST_READ,
		({ models, roles }): ModelListValue => ({ models, roles }),
		NO_LIST,
	);
	return start === undefined ? null : <MakeForm {...props} start={start} />;
}

/** The make form over `start`: every change stays here until Make. */
function MakeForm({ blocked, onState, prefill, start, workspace }: Make & { readonly start: ModelListValue }) {
	const [value, setValue] = useState<ModelListValue>({ ...start, ...prefill });
	useMakeState(onState, () => ({ kind: "ready", input: value }), [value]);
	return (
		<div inert={blocked}>
			<ModelListRows
				workspace={workspace}
				value={value}
				onModels={(models) => setValue((now) => ({ ...now, models }))}
				onRoles={(roles) => setValue((now) => ({ ...now, roles }))}
			/>
		</div>
	);
}
