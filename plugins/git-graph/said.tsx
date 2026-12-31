// A text the repository says, as text and nothing else, and the labels it has.

import { CopyButton } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { Label } from "./contract.ts";
import styles from "./git-graph.module.css";
import { messages } from "./messages.ts";

/** `children` isolated from what stands around it: a name may hold characters that turn the writing direction. */
export function Said({ children, className }: { readonly children: string; readonly className?: string | undefined }) {
	return (
		<bdi className={className} title={children}>
			{children}
		</bdi>
	);
}

/** Labels in a row, or with a button that copies each name. */
export function Labels({
	labels,
	more = 0,
	copy = false,
}: {
	readonly labels: readonly Label[];
	readonly more?: number;
	readonly copy?: boolean;
}) {
	const { t } = useMessages(messages);
	return labels.length === 0 ? null : (
		<span className={styles.labels}>
			{labels.map(({ kind, name, ref }) => (
				<span className={styles.label} data-git-label={kind} key={ref}>
					<Said>{name}</Said>
					{copy && kind !== "head" ? (
						<CopyButton aria-label={t("copyName", name)} copiedLabel={t("copied")} value={name} />
					) : null}
				</span>
			))}
			{more > 0 ? <span className={styles.label}>{t("moreLabels", more)}</span> : null}
		</span>
	);
}
