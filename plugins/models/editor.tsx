// The model list's rows: each model with Pi Roam's own model picker, its thinking level, its place in the order and who
// reviews its work, then the models for roles. The level has a row of its own, because the picker knows no "Automatic". The Settings part and the make form both draw them. A model not on offer here stays in the
// list with the reason it is skipped. Each change hands over the whole new list.

import { Dropdown, IconButton, Stack } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type ModelChoice, THINKING_LEVELS, type ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import {
	ArrowDownwardIcon,
	ArrowUpwardIcon,
	DeleteIcon,
	ErrorLine,
	InputRow,
	RowHeading,
	RowList,
	RowNote,
	useMessages,
	usePopup,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type ReactNode, useState } from "react";
import { MAX_MODELS, MAX_ROLES, type ModelEntry, type ModelListValue, type RoleModels } from "./contract.ts";
import { isRoleName, modelsProblem, moved, withoutRole } from "./list.ts";
import { messages } from "./messages.ts";
import { offerOf, onOffer, reviewerFor } from "./offered.ts";

/** What the rows take: the list, and how to change it (none: read only). */
export type ModelListRowsProps = {
	readonly workspace: WorkspaceId;
	readonly value: ModelListValue;
	readonly onModels?: ((models: ModelEntry[]) => void) | undefined;
	readonly onRoles?: ((roles: RoleModels) => void) | undefined;
	/** A change is on its way: the buttons wait for it. */
	readonly pending?: boolean;
	readonly error?: string | undefined;
};

/** The rows (see the file's head). */
export function ModelListRows({ workspace, value, onModels, onRoles, pending = false, error }: ModelListRowsProps) {
	const { t } = useMessages(messages);
	const [duplicate, setDuplicate] = useState<string>();
	const held = useSessionModels(workspace, "new");
	const rows = held.kind === "ready" ? held.rows : undefined;
	const { models, roles } = value;
	const change =
		onModels === undefined
			? undefined
			: (next: ModelEntry[]) => {
					const problem = modelsProblem(next);
					setDuplicate(problem?.kind === "duplicate" ? t("duplicate", problem.model) : undefined);
					if (problem === undefined) onModels(next);
				};
	return (
		<Stack align="stretch" data-model-list aria-busy={pending} gap="small">
			<RowNote>{t("note")}</RowNote>
			<RowNote>{t("levelNote")}</RowNote>
			<ErrorLine text={held.kind === "failed" ? held.error : held.kind === "unavailable" ? held.why : undefined} />
			{models.length === 0 ? <RowNote>{t("empty")}</RowNote> : null}
			{models.map((entry, at) => (
				<Model
					key={JSON.stringify([entry.provider, entry.model])}
					heading={at === 0 ? t("preferred") : t("fallback", at + 1)}
					entry={entry}
					rows={rows}
					onChange={change && ((next) => change(models.with(at, next)))}
					note={<ReviewedBy entry={entry} models={models} rows={rows} />}
				>
					{change === undefined ? null : (
						<>
							<Act
								label={t("moveUp", entry.model)}
								disabled={pending || at === 0}
								onPress={() => change(moved(models, at, at - 1))}
							>
								<ArrowUpwardIcon />
							</Act>
							<Act
								label={t("moveDown", entry.model)}
								disabled={pending || at === models.length - 1}
								onPress={() => change(moved(models, at, at + 1))}
							>
								<ArrowDownwardIcon />
							</Act>
							<Act
								label={t("remove", entry.model)}
								disabled={pending}
								onPress={() => change(models.toSpliced(at, 1))}
							>
								<DeleteIcon />
							</Act>
						</>
					)}
				</Model>
			))}
			{change === undefined ? null : models.length >= MAX_MODELS ? (
				<RowNote>{t("full", MAX_MODELS)}</RowNote>
			) : (
				<Add label={t("add")} rows={rows} onAdd={(entry) => change([...models, entry])} />
			)}
			<ErrorLine text={duplicate ?? error} />
			<Roles roles={roles} rows={rows} pending={pending} onRoles={onRoles} />
		</Stack>
	);
}

/** The models for roles, by role, and a new one's name and model. */
function Roles({
	roles,
	rows,
	pending,
	onRoles,
}: {
	readonly roles: RoleModels;
	readonly rows: readonly ProviderRows[] | undefined;
	readonly pending: boolean;
	readonly onRoles: ((roles: RoleModels) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const [name, setName] = useState("");
	const entries = Object.entries(roles);
	if (onRoles === undefined && entries.length === 0) return null;
	const taken = Object.hasOwn(roles, name);
	const problem = name === "" ? undefined : taken ? t("roleTaken", name) : isRoleName(name) ? undefined : t("badRole", name);
	return (
		<div data-model-list-roles>
			<RowHeading>{t("roles")}</RowHeading>
			<RowNote>{t("rolesNote")}</RowNote>
			{entries.map(([role, entry]) => (
				<Model
					key={role}
					heading={role}
					entry={entry}
					rows={rows}
					onChange={onRoles && ((next) => onRoles({ ...roles, [role]: next }))}
				>
					{onRoles === undefined ? null : (
						<Act label={t("remove", role)} disabled={pending} onPress={() => onRoles(withoutRole(roles, role))}>
							<DeleteIcon />
						</Act>
					)}
				</Model>
			))}
			{onRoles === undefined ? null : entries.length >= MAX_ROLES ? (
				<RowNote>{t("rolesFull", MAX_ROLES)}</RowNote>
			) : (
				<>
					<RowNote>{t("addRole")}</RowNote>
					<RowList>
						<InputRow
							data={{ "data-model-list-role-name": "" }}
							label={t("roleName")}
							value={name}
							onChange={(next) => setName(next.trim())}
						/>
						{name === "" || problem !== undefined ? null : (
							<ModelPicker
								models={rows && withoutLevels(rows)}
								value={null}
								variant="rows"
								onChange={(choice) => {
									onRoles({ ...roles, [name]: entryOf(choice, rows) });
									setName("");
								}}
							/>
						)}
					</RowList>
					<ErrorLine text={problem} />
				</>
			)}
		</div>
	);
}

/** Why an entry is skipped, by the message that says so. */
const SKIPPED = {
	"no-provider": "noProvider",
	"no-name": "noName",
	"shared-name": "sharedName",
	"no-model": "noModel",
} as const;

/** One entry: its heading with its buttons, Pi Roam's picker, why it is skipped, and `note` while it is on offer. */
function Model({
	heading,
	entry,
	rows,
	onChange,
	note,
	children,
}: {
	readonly heading: string;
	readonly entry: ModelEntry;
	readonly rows: readonly ProviderRows[] | undefined;
	readonly onChange: ((entry: ModelEntry) => void) | undefined;
	readonly note?: ReactNode;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const offer = rows === undefined ? undefined : offerOf(entry, rows);
	const model = offer?.kind === "offered" ? offer.model : undefined;
	const gone = offer !== undefined && model === undefined;
	// Another model starts automatic, as a new entry does: a level was chosen for the model that was there. The same one
	// picked again changes nothing.
	const pick =
		onChange &&
		((choice: ModelChoice) => {
			if (choice.provider !== model?.choice.provider || choice.model !== model.choice.model) onChange(entryOf(choice, rows));
		});
	return (
		<section aria-label={`${heading} ${entry.model}`} data-model-list-entry={offer?.kind ?? "loading"}>
			<RowNote end={children}>{heading}</RowNote>
			<RowList>
				{gone ? <ValueRow label={t("saved")} value={entry.model} /> : null}
				{gone && pick === undefined ? null : (
					<ModelPicker
						models={rows && withoutLevels(rows)}
						value={model?.choice ?? null}
						variant="rows"
						{...(pick === undefined ? {} : { onChange: pick })}
					/>
				)}
				{offer === undefined ? null : (
					<Level
						shown={entry.thinking === undefined ? undefined : (model?.choice.thinking ?? entry.thinking)}
						levels={model?.levels ?? THINKING_LEVELS}
						onChange={onChange && ((level) => onChange(atLevel(entry, level)))}
					/>
				)}
			</RowList>
			{offer === undefined ? null : offer.kind === "offered" ? (
				note
			) : (
				<ErrorLine text={t(SKIPPED[offer.kind], offer.provider)} />
			)}
		</section>
	);
}

/** How "Automatic" is named among the levels of the dropdown; it is stored as no level. */
const AUTOMATIC = "automatic";
type ShownLevel = ThinkingLevel | typeof AUTOMATIC;

/** An entry's thinking level, `undefined` for "Automatic"; nothing for a model that has no levels to choose from. */
function Level({
	shown,
	levels,
	onChange,
}: {
	readonly shown: ThinkingLevel | undefined;
	readonly levels: readonly ThinkingLevel[];
	readonly onChange: ((level: ThinkingLevel | undefined) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	if (levels.length < 2) return null;
	const nameOf = (level: ShownLevel) => (level === AUTOMATIC ? t("automatic") : level);
	const value: ShownLevel = shown ?? AUTOMATIC;
	if (onChange === undefined) return <ValueRow label={t("thinking")} value={nameOf(value)} />;
	return (
		<ValueRow
			label={t("thinking")}
			control={
				<Dropdown.Root
					value={value}
					open={popup.open}
					onOpenChange={popup.onOpenChange}
					onValueChange={(next) => {
						if (next !== null && next !== value) onChange(next === AUTOMATIC ? undefined : next);
					}}
				>
					<Dropdown.Trigger aria-label={t("thinking")} density="compact" variant="ghost">
						<Dropdown.Value>{nameOf}</Dropdown.Value>
						<Dropdown.Icon />
					</Dropdown.Trigger>
					<Dropdown.Portal>
						<Dropdown.Positioner>
							<Dropdown.Popup>
								<Dropdown.List>
									{([AUTOMATIC, ...levels] as const).map((level) => (
										<Dropdown.Item key={level} value={level}>
											<Dropdown.ItemText>{nameOf(level)}</Dropdown.ItemText>
											<Dropdown.ItemIndicator />
										</Dropdown.Item>
									))}
								</Dropdown.List>
							</Dropdown.Popup>
						</Dropdown.Positioner>
					</Dropdown.Portal>
				</Dropdown.Root>
			}
		/>
	);
}

/** A picker for one more model. */
function Add({
	label,
	rows,
	onAdd,
}: {
	readonly label: string;
	readonly rows: readonly ProviderRows[] | undefined;
	readonly onAdd: (entry: ModelEntry) => void;
}) {
	return (
		<section aria-label={label} data-model-list-add>
			<RowNote>{label}</RowNote>
			<RowList>
				<ModelPicker models={rows && withoutLevels(rows)} value={null} variant="rows" onChange={(choice) => onAdd(entryOf(choice, rows))} />
			</RowList>
		</section>
	);
}

/** Who reviews work done by `entry`, as the agents are told. */
function ReviewedBy({
	entry,
	models,
	rows,
}: {
	readonly entry: ModelEntry;
	readonly models: readonly ModelEntry[];
	readonly rows: readonly ProviderRows[] | undefined;
}) {
	const { t } = useMessages(messages);
	if (rows === undefined) return null;
	const offer = offerOf(entry, rows);
	if (offer.kind !== "offered") return null;
	const reviewer = reviewerFor(offer.model.vendor, onOffer(models, rows));
	return <RowNote>{reviewer === undefined ? t("notReviewed") : t("reviewedBy", reviewer.name, reviewer.account)}</RowNote>;
}

/** A small button of an entry, named by what it does. */
function Act({
	label,
	disabled,
	onPress,
	children,
}: {
	readonly label: string;
	readonly disabled: boolean;
	readonly onPress: () => void;
	readonly children: ReactNode;
}) {
	return (
		<IconButton aria-label={label} title={label} disabled={disabled} focusableWhenDisabled onClick={onPress}>
			{children}
		</IconButton>
	);
}

/** The rows for Pi Roam's picker, which shows a level of its own only for a model that reasons: ours has "Automatic". */
function withoutLevels(rows: readonly ProviderRows[]): readonly ProviderRows[] {
	return rows.map((row) => ({ ...row, models: row.models.map((model) => ({ ...model, reasoning: false })) }));
}

/** `entry` at `level`; `undefined` is "Automatic". */
function atLevel({ thinking: _, ...entry }: ModelEntry, level: ThinkingLevel | undefined): ModelEntry {
	return level === undefined ? entry : { ...entry, thinking: level };
}

/**
 * A pick as an entry: that provider and no other, with its name for when it is gone. Its level is "Automatic": the
 * picker always hands one over, also when nobody chose it.
 */
function entryOf({ provider, model }: ModelChoice, rows: readonly ProviderRows[] | undefined): ModelEntry {
	return { provider, model, account: rows?.find((row) => row.provider === provider)?.name || provider };
}
