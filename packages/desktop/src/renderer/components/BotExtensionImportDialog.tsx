import type { ClientParams } from "@metis/app-protocol";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { X } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { DialogFrame } from "./DialogFrame.tsx";
import { sourceLabel } from "./extension-source-label.ts";
import { MenuSelect } from "./MenuSelect.tsx";

type WorkItem = ClientParams<"bot/extensions/import">["item"];
const itemLabels = { skills: "Skill", mcp: "MCP", hooks: "Hook" } as const;
type Option = { key: string; name: string; item: WorkItem };

export function BotExtensionImportDialog({
	api,
	botId,
	section,
	projects,
	onClose,
	onImported,
}: {
	readonly api: Pick<MetisDesktopApi, "listSkills" | "listMcpServers" | "listHooks" | "importBotExtension">;
	readonly botId: string;
	readonly section: "skills" | "mcp" | "hooks";
	readonly projects: readonly { cwd: string; name: string }[];
	readonly onClose: () => void;
	readonly onImported: () => void;
}) {
	const { t } = useTranslation();
	const cancel = useRef<HTMLButtonElement>(null);
	const [cwd, setCwd] = useState<string | null>(null);
	const [rows, setRows] = useState<Option[]>([]);
	const [selected, setSelected] = useState("");
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	useEffect(() => {
		let current = true;
		setLoading(true);
		setError("");
		setRows([]);
		setSelected("");
		async function load(): Promise<Option[]> {
			if (section === "hooks")
				return (await api.listHooks()).hooks.map((hook) => ({
					key: hook.id,
					name: hook.name,
					item: { kind: "hook", id: hook.id },
				}));
			if (section === "mcp")
				return (await api.listMcpServers({ cwd })).servers.map((server) => ({
					key: `${server.scope}:${server.name}`,
					name: server.name,
					item: { kind: "mcp", scope: server.scope, name: server.name, cwd },
				}));
			return (await api.listSkills({ cwd })).skills.flatMap((skill) =>
				skill.source
					? [
							{
								key: `${skill.source}:${skill.name}`,
								name: skill.name,
								item: { kind: "skill" as const, source: skill.source, name: skill.name, cwd },
							},
						]
					: [],
			);
		}
		void load()
			.then(
				(options) => {
					if (current) {
						setRows(options);
						setSelected(options[0]?.key ?? "");
					}
				},
				(cause) => {
					if (current) setError(cause instanceof Error ? cause.message : String(cause));
				},
			)
			.finally(() => {
				if (current) setLoading(false);
			});
		return () => {
			current = false;
		};
	}, [api, cwd, section]);

	const sourceOptions = useMemo(
		() => [
			{ value: "", label: t("Work") },
			...projects.map((project) => ({ value: project.cwd, label: project.name })),
		],
		[projects, t],
	);

	const itemOptions = useMemo(
		() =>
			rows.map(({ key, name, item }) => ({
				value: key,
				label:
					item.kind === "hook"
						? name
						: `${name} · ${t(sourceLabel(item.kind === "skill" ? item.source : item.scope))}`,
			})),
		[rows, t],
	);

	async function copy() {
		const row = rows.find((option) => option.key === selected);
		if (!row || saving) return;
		setSaving(true);
		setError("");
		try {
			await api.importBotExtension({ requestId: crypto.randomUUID(), botId, item: row.item });
			onImported();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
			setSaving(false);
		}
	}
	return (
		<DialogFrame
			cancellable={!saving}
			className="mcp-dialog dialog-form-dialog bot-import-dialog"
			titleId="bot-import-title"
			descriptionId="bot-import-description"
			initialFocus={cancel}
			onCancel={onClose}
		>
			<header className="bot-modal-header bot-import-header">
				<div>
					<h2 id="bot-import-title">{t("Import from Work")}</h2>
					<p id="bot-import-description">{t("Copy an existing configuration into this Bot.")}</p>
				</div>
				<button aria-label={t("Close")} disabled={saving} onClick={onClose} type="button">
					<X aria-hidden="true" size={iconSize.md} />
				</button>
			</header>
			<div className="bot-modal-body bot-import-body">
				{section !== "hooks" && projects.length > 0 && (
					<div className="bot-modal-field bot-import-field">
						<span>{t("Work source")}</span>
						<MenuSelect<string>
							ariaLabel={t("Work source")}
							className="bot-menu-select"
							disabled={saving}
							menuBoundary="viewport"
							onChange={(value) => setCwd(value || null)}
							options={sourceOptions}
							value={cwd ?? ""}
						/>
					</div>
				)}
				<div className="bot-modal-field bot-import-field">
					<span>{t(itemLabels[section])}</span>
					<MenuSelect<string>
						ariaLabel={t(itemLabels[section])}
						className="bot-menu-select"
						disabled={loading || saving || !rows.length}
						menuBoundary="viewport"
						onChange={setSelected}
						options={itemOptions}
						placeholder={loading ? t("Loading…") : t("Select")}
						value={selected}
					/>
				</div>
				{!loading && !rows.length && !error && (
					<output className="bot-import-empty">{t("Nothing to import from Work.")}</output>
				)}
				{error && (
					<p className="bot-modal-error bot-import-error" role="alert">
						{error}
					</p>
				)}
			</div>
			<footer className="mcp-dialog-actions bot-modal-footer bot-import-footer">
				<button ref={cancel} className="button-secondary" type="button" disabled={saving} onClick={onClose}>
					{t("Cancel")}
				</button>
				<button
					className="button-primary"
					type="button"
					disabled={loading || saving || !selected}
					onClick={() => void copy()}
				>
					{saving ? t("Importing…") : t("Import")}
				</button>
			</footer>
		</DialogFrame>
	);
}
