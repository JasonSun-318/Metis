import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SystemNotice } from "./SystemNotice.tsx";

export function StartupWarnings({
	local = [],
	server = [],
}: {
	readonly local?: readonly string[];
	readonly server?: readonly string[];
}) {
	const { t } = useTranslation();
	const key = JSON.stringify([local, server]);
	const [dismissed, setDismissed] = useState<string>();
	if (local.length + server.length === 0 || dismissed === key) return null;
	return (
		<SystemNotice
			tone="warning"
			title="Some local data could not be migrated"
			message={`${t("Original data has been retained. Fix the reported errors and restart Metis to retry.")}\n${[...local, ...server].join("\n")}`}
			onDismiss={() => setDismissed(key)}
		/>
	);
}
