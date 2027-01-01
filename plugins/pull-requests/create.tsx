// The form to make a pull request of the branch, as it is on the host: nothing is pushed here.

import { Button, Input, TextArea } from "@earendil-works/elanor-react";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { Found, Ref } from "./contract.ts";
import { messages } from "./messages.ts";
import { type Calls, Note } from "./parts.tsx";
import styles from "./pull-requests.module.css";
import { visible } from "./said.tsx";

type From = NonNullable<Extract<Found, { readonly kind: "ready" }>["create"]>;

export function CreateForm({
	at,
	branch,
	calls,
	from,
	onMade,
}: {
	readonly at: Location;
	readonly branch: string;
	readonly calls: Calls;
	readonly from: From;
	readonly onMade: (ref: Ref) => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction();
	const [repo, setRepo] = useState(from.targets[0]!.repo);
	const target = from.targets.find((each) => each.repo === repo) ?? from.targets[0]!;
	const [title, setTitle] = useState(from.title);
	/** As typed; before that the usual one of the repository. */
	const [typed, setTyped] = useState<string>();
	const [body, setBody] = useState("");
	const [draft, setDraft] = useState(false);
	const base = typed ?? target.base;
	const create = async () => {
		const request = { at, host: target.host, login: from.login, source: from.source, branch, repo: target.repo, base, title, body, draft };
		const made = await action.run((ctx) => calls.create(request, ctx));
		if (made.kind === "done") onMade(made.value);
	};
	return (
		<form
			className={styles.form}
			data-pull-request-create=""
			onSubmit={(event) => {
				event.preventDefault();
				void create();
			}}
		>
			<Note>{t("none", visible(branch))}</Note>
			{from.differs ? <Note>{t("differs")}</Note> : null}
			<label className={styles.field}>
				{t("createTitle")}
				<Input maxLength={255} onValueChange={setTitle} required value={title} />
			</label>
			{from.targets.length > 1 ? (
				<label className={styles.field}>
					{t("createInto")}
					<select className={styles.select} onChange={(event) => setRepo(event.target.value)} value={target.repo}>
						{from.targets.map((each) => (
							<option key={each.repo} value={each.repo}>
								{each.repo}
							</option>
						))}
					</select>
				</label>
			) : null}
			<label className={styles.field}>
				{t("createBase")}
				<Input maxLength={255} onValueChange={setTyped} required value={base} />
			</label>
			<label className={styles.field}>
				{t("createBody")}
				<TextArea maxLength={30_000} onValueChange={setBody} rows={4} value={body} />
			</label>
			<label className={styles.choice}>
				<input checked={draft} onChange={(event) => setDraft(event.target.checked)} type="checkbox" />
				{t("createDraft")}
			</label>
			<ErrorLine text={action.error === undefined ? undefined : visible(action.error)} />
			<Button hierarchy="primary" pending={action.pending} type="submit">
				{t("create", target.provider)}
			</Button>
		</form>
	);
}
