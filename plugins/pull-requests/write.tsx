// A field to write a comment in.

import { Button, TextArea } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState, useSyncExternalStore } from "react";
import { messages } from "./messages.ts";
import styles from "./pull-requests.module.css";

/** What was typed and not sent, by what it is for: a thread's field goes away when somebody resolves the thread. */
const drafts = new Map<string, string>();
/** The fields whose text is on its way. */
const sending = new Set<string>();
/** Two views may show the same field: both have its one text. */
const listeners = new Set<() => void>();

function listen(changed: () => void) {
	listeners.add(changed);
	return () => listeners.delete(changed);
}

/** A field that opens at a press, and its button. What was typed stays until it is sent. */
export function Write({
	draft,
	label,
	busy,
	start = false,
	onClose,
	onSend,
	children,
}: {
	readonly draft: string;
	readonly label: string;
	readonly busy: boolean;
	/** Open from the start, without a button to open it. */
	readonly start?: boolean;
	readonly onClose?: () => void;
	readonly onSend: (body: string) => Promise<boolean>;
	readonly children: string;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(start || drafts.has(draft));
	const body = useSyncExternalStore(listen, () => drafts.get(draft) ?? "");
	const out = useSyncExternalStore(listen, () => sending.has(draft));
	const tell = () => {
		for (const changed of listeners) changed();
	};
	const type = (text: string) => {
		if (text === "") drafts.delete(draft);
		else drafts.set(draft, text);
		tell();
	};
	const close = () => {
		setOpen(false);
		onClose?.();
	};
	if (!open)
		return (
			<Button density="compact" hierarchy="tertiary" onClick={() => setOpen(true)}>
				{children}
			</Button>
		);
	const send = async () => {
		if (sending.has(draft)) return;
		sending.add(draft);
		tell();
		try {
			if (!(await onSend(body))) return;
			if (drafts.get(draft) === body) type("");
			close();
		} finally {
			sending.delete(draft);
			tell();
		}
	};
	return (
		<div className={styles.write}>
			<TextArea aria-label={label} autoFocus disabled={busy || out} maxLength={30_000} onValueChange={type} rows={3} value={body} />
			<div className={styles.buttons}>
				<Button disabled={body.trim() === ""} hierarchy="primary" onClick={() => void send()} pending={busy || out}>
					{children}
				</Button>
				<Button hierarchy="tertiary" onClick={close}>
					{t("cancel")}
				</Button>
			</div>
		</div>
	);
}
