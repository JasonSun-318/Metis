import { isWorkMode, WORK_MODE_KEY } from "./work-mode.ts";

const PROJECT_PREFERENCES_KEY = "metis.projectPreferences.v3";
const LEGACY_PROJECT_KEYS = ["metis.projectPreferences.v2", "metis.projectPreferences.v1"] as const;
const SESSION_GROUPING_KEY = "metis.session-grouping.v2";
const LEGACY_SESSION_GROUPING_KEY = "metis.session-grouping.v1";
const GROUPING_VALUES = ["date", "project", "status", "unread", "none"] as const;
const MAX_ALIAS_CODE_POINTS = 80;

function parseDocument(raw: string): Record<string, unknown>[] {
	const parsed: unknown = JSON.parse(raw);
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid project preferences");
	const record = parsed as Record<string, unknown>;
	if (record.version !== 1 || !Array.isArray(record.entries)) throw new Error("Invalid project preferences version");
	for (const entry of record.entries) {
		if (
			!entry ||
			typeof entry !== "object" ||
			Array.isArray(entry) ||
			typeof entry.cwd !== "string" ||
			!entry.cwd.trim() ||
			typeof entry.pinned !== "boolean" ||
			(entry.alias !== undefined && typeof entry.alias !== "string")
		)
			throw new Error("Invalid project preference entry");
	}
	return record.entries;
}

function migrateProjectPreferences(storage: Storage, workMode: string): void {
	const current = storage.getItem(PROJECT_PREFERENCES_KEY);
	if (current !== null) {
		parseDocument(current);
		return;
	}
	let legacy: Record<string, unknown>[] | undefined;
	for (const key of LEGACY_PROJECT_KEYS) {
		const raw = storage.getItem(key);
		if (raw === null) continue;
		legacy = parseDocument(raw);
		break;
	}
	if (!legacy) return;
	const merged = new Map<string, Record<string, unknown>>();
	const ranked = [...legacy].sort((left, right) => Number(right.mode === workMode) - Number(left.mode === workMode));
	for (const entry of ranked) {
		const cwd = entry.cwd as string;
		if (merged.has(cwd)) continue;
		const alias =
			typeof entry.alias === "string" ? [...entry.alias.trim()].slice(0, MAX_ALIAS_CODE_POINTS).join("") : undefined;
		merged.set(cwd, { cwd, pinned: entry.pinned, ...(alias ? { alias } : {}) });
	}
	storage.setItem(
		PROJECT_PREFERENCES_KEY,
		JSON.stringify({
			version: 1,
			entries: [...merged.values()].sort((left, right) => String(left.cwd).localeCompare(String(right.cwd))),
		}),
	);
	for (const key of LEGACY_PROJECT_KEYS) storage.removeItem(key);
}

function migrateSessionGrouping(storage: Storage, workMode: string): void {
	const current = storage.getItem(SESSION_GROUPING_KEY);
	if (current !== null && GROUPING_VALUES.includes(current as (typeof GROUPING_VALUES)[number])) return;
	const raw = storage.getItem(LEGACY_SESSION_GROUPING_KEY);
	if (raw === null) return;
	const legacy = JSON.parse(raw) as Record<string, unknown> | null;
	const selected = legacy?.[workMode];
	if (typeof selected !== "string" || !GROUPING_VALUES.includes(selected as (typeof GROUPING_VALUES)[number])) {
		throw new Error("Invalid legacy session grouping");
	}
	storage.setItem(SESSION_GROUPING_KEY, selected);
	storage.removeItem(LEGACY_SESSION_GROUPING_KEY);
}

export function migrateLegacyDesktopPreferences(storage: Storage = localStorage): readonly string[] {
	const failures: string[] = [];
	let workMode = "chat";
	try {
		const stored = storage.getItem(WORK_MODE_KEY);
		workMode = isWorkMode(stored) ? stored : storage.getItem("metis.activeSessionId.code") === null ? "chat" : "code";
		if (stored !== workMode) storage.setItem(WORK_MODE_KEY, workMode);
	} catch (cause) {
		failures.push(`${WORK_MODE_KEY}: ${String(cause)}`);
	}
	for (const [key, migrate] of [
		[PROJECT_PREFERENCES_KEY, migrateProjectPreferences],
		[SESSION_GROUPING_KEY, migrateSessionGrouping],
	] as const) {
		try {
			migrate(storage, workMode);
		} catch (cause) {
			failures.push(`${key}: ${String(cause)}`);
		}
	}
	return failures;
}
