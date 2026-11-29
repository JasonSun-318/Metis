import type { ThinkingLevel } from "@metis/agent-core";
import type { Transport } from "@metis/ai";
import { randomUUID } from "crypto";
import { existsSync, mkdirSync, readFileSync } from "fs";
import { dirname, join } from "path";
import lockfile from "proper-lockfile";
import { isDeepStrictEqual } from "util";
import { getAgentDir, getMetisEnv, getProjectConfigDir } from "../config.ts";
import { acquireLockSyncWithRetry } from "../utils/lock-retry.ts";
import { normalizePath, resolvePath } from "../utils/paths.ts";
import { replaceFileAtomicallySync } from "./durable-file.ts";
import { DEFAULT_HTTP_IDLE_TIMEOUT_MS, parseHttpIdleTimeoutMs } from "./http-dispatcher.ts";
import {
	type ImageGenerationConfig,
	type ImageGenerationConfigurationView,
	normalizeImageGenerationConfig,
} from "./image-generation/config.ts";
import { type AutoCommandRule, normalizeAutoCommandRules } from "./permissions/auto-command-rules.ts";
import {
	createDefaultPermissionRules,
	MAX_PERMISSION_RULES,
	MAX_USER_PERMISSION_RULES,
	normalizePermissionRules,
	type PermissionRule,
} from "./permissions/permission-rules.ts";
import {
	normalizePermissionReviewerConfig,
	type PermissionReviewerConfig,
	type PermissionReviewerView,
	type ReviewerConfigurationStatus,
} from "./permissions/reviewer-config.ts";
import { isWebSearchProvider, type WebSearchProvider } from "./web-search-config.ts";

export interface CompactionSettings {
	enabled?: boolean; // default: true
	reserveTokens?: number; // default: 16384
	keepRecentTokens?: number; // default: 20000
}

export interface PromptCacheSettings {
	historyAnchors?: boolean; // default: true
	microcompaction?: "legacy" | "pressure" | "off"; // default: "legacy"
	diagnostics?: boolean; // default: false
}

export interface BranchSummarySettings {
	reserveTokens?: number; // default: 16384 (tokens reserved for prompt + LLM response)
	skipPrompt?: boolean; // default: false - when true, skips "Summarize branch?" prompt and defaults to no summary
}

export interface ProviderRetrySettings {
	timeoutMs?: number; // SDK/provider request timeout in milliseconds
	maxRetries?: number; // SDK/provider retry attempts
	maxRetryDelayMs?: number; // default: 60000 (max server-requested delay before failing)
}

export interface RetrySettings {
	enabled?: boolean; // default: true
	maxRetries?: number; // default: 3
	baseDelayMs?: number; // default: 2000 (exponential backoff: 2s, 4s, 8s)
	provider?: ProviderRetrySettings;
}

/** Vault memory settings (global scope only). */
export interface MemorySettings {
	dream?: {
		enabled?: boolean; // default: true
		model?: { provider: string; modelId: string };
		minHours?: number; // default: 24
		minSessions?: number; // default: 5
		maxUnusedDays?: number; // default: 90
	};
	activeContext?: boolean; // default: false
}

export interface TerminalSettings {
	clearOnShrink?: boolean; // default: false (clear empty rows when content shrinks)
	showTerminalProgress?: boolean; // default: false (OSC 9;4 terminal progress indicators)
}

export interface ThinkingBudgetsSettings {
	minimal?: number;
	low?: number;
	medium?: number;
	high?: number;
}

export interface MarkdownSettings {
	codeBlockIndent?: string; // default: "  "
}

export interface WebSearchSettings {
	enabled?: boolean;
	provider?: WebSearchProvider;
}

export type DefaultProjectTrust = "ask" | "always" | "never";

export type TransportSetting = Transport;

export interface McpCommonServerSettings {
	description?: string;
	enabled?: boolean;
	required?: boolean;
	startupTimeoutSec?: number;
	toolTimeoutSec?: number;
	enabledTools?: string[];
	disabledTools?: string[];
	/** Internal, non-secret pointer to the active versioned credential. */
	credentialVersion?: string;
}

export interface McpStdioServerSettings extends McpCommonServerSettings {
	command: string;
	args?: string[];
	env?: Record<string, string>;
	envVars?: string[];
	cwd?: string;
	url?: never;
}

export interface McpHttpServerSettings extends McpCommonServerSettings {
	url: string;
	bearerTokenEnvVar?: string;
	httpHeaders?: Record<string, string>;
	envHttpHeaders?: Record<string, string>;
	command?: never;
}

export type McpServerSettings = McpStdioServerSettings | McpHttpServerSettings;

/**
 * Package source for npm/git packages.
 * - String form: load all resources from the package
 * - Object form: filter which resources to load
 * - autoload=false: start empty and only apply explicit resource patterns
 */
export type PackageSource =
	| string
	| {
			source: string;
			autoload?: boolean;
			extensions?: string[];
			skills?: string[];
			prompts?: string[];
			themes?: string[];
	  };

export interface Settings {
	defaultProvider?: string;
	defaultModel?: string;
	defaultThinkingLevel?: ThinkingLevel;
	transport?: TransportSetting; // default: "auto"
	steeringMode?: "all" | "one-at-a-time";
	followUpMode?: "all" | "one-at-a-time";
	theme?: string;
	compaction?: CompactionSettings;
	promptCache?: PromptCacheSettings;
	branchSummary?: BranchSummarySettings;
	retry?: RetrySettings;
	hideThinkingBlock?: boolean;
	showCacheMissNotices?: boolean; // default: false - show transcript notices for significant prompt-cache misses
	externalEditor?: string; // Command for Ctrl+G external editor; takes precedence over VISUAL/EDITOR
	shellPath?: string; // Custom shell path (e.g., for Cygwin users on Windows); supports leading ~ expansion
	quietStartup?: boolean;
	defaultProjectTrust?: DefaultProjectTrust; // default: "ask"; global setting only
	shellCommandPrefix?: string; // Prefix prepended to every bash command (e.g., "shopt -s expand_aliases" for alias support)
	npmCommand?: string[]; // Command used for npm package lookup/install operations, argv-style (e.g., ["mise", "exec", "node@20", "--", "npm"])
	enableProviderAttribution?: boolean; // default: false
	enableAnalytics?: boolean; // default: false - opt-in analytics data sharing
	trackingId?: string; // analytics tracking identifier, generated when analytics is enabled
	packages?: PackageSource[]; // Array of npm/git package sources (string or object with filtering)
	extensions?: string[]; // Array of local extension file paths or directories
	skills?: string[]; // Array of local skill file paths or directories
	disabledSkills?: string[];
	prompts?: string[]; // Array of local prompt template paths or directories
	themes?: string[]; // Array of local theme file paths or directories
	enableSkillCommands?: boolean; // default: true - register skills as /skill:name commands
	autoMemoryEnabled?: boolean; // default: true; global setting only
	memory?: MemorySettings; // global setting only
	terminal?: TerminalSettings;
	enabledModels?: string[]; // Model patterns for cycling (same format as --models CLI flag)
	doubleEscapeAction?: "fork" | "tree" | "none"; // Action for double-escape with empty editor (default: "tree")
	treeFilterMode?: "default" | "no-tools" | "user-only" | "labeled-only" | "all"; // Default filter when opening /tree
	thinkingBudgets?: ThinkingBudgetsSettings; // Custom token budgets for thinking levels
	editorPaddingX?: number; // Horizontal padding for input editor (default: 0)
	outputPad?: 0 | 1; // Horizontal padding for chat message output (default: 1)
	autocompleteMaxVisible?: number; // Max visible items in autocomplete dropdown (default: 5)
	showHardwareCursor?: boolean; // Show terminal cursor while still positioning it for IME
	markdown?: MarkdownSettings;
	sessionDir?: string; // Custom session storage directory (same format as --session-dir CLI flag)
	httpProxy?: string; // Proxy URL applied as HTTP_PROXY and HTTPS_PROXY for Metis-managed HTTP clients
	httpIdleTimeoutMs?: number; // HTTP header/body idle timeout in milliseconds; 0 disables it
	websocketConnectTimeoutMs?: number; // WebSocket connect/open handshake timeout in milliseconds; 0 disables it
	mcpServers?: Record<string, McpServerSettings>;
	webSearch?: WebSearchSettings; // global-only opt-in external search
	autoCommandRules?: AutoCommandRule[]; // legacy Auto-mode command allowlist; migrated once into permissionRules
	permissionRules?: PermissionRule[]; // global-only effective permission rules (defaults + user entries)
	permissionRulesVersion?: number; // 1 once the global rule list has been initialized or migrated
	permissionReviewer?: PermissionReviewerConfig; // global-only independent Auto approval model
	imageGeneration?: ImageGenerationConfig; // global-only independent image generation service
	autoReviewerEnabled?: boolean; // global-only; default false
	autoSessionTitle?: boolean; // global-only; default true
}

/** Deep merge settings: project/overrides take precedence, nested objects merge recursively */
function deepMergeSettings(base: Settings, overrides: Settings): Settings {
	const result: Settings = { ...base };

	for (const key of Object.keys(overrides) as (keyof Settings)[]) {
		const overrideValue = overrides[key];
		const baseValue = base[key];

		if (overrideValue === undefined) {
			continue;
		}

		// For nested objects, merge recursively
		if (
			typeof overrideValue === "object" &&
			overrideValue !== null &&
			!Array.isArray(overrideValue) &&
			typeof baseValue === "object" &&
			baseValue !== null &&
			!Array.isArray(baseValue)
		) {
			(result as Record<string, unknown>)[key] = { ...baseValue, ...overrideValue };
		} else {
			// For primitives and arrays, override value wins
			(result as Record<string, unknown>)[key] = overrideValue;
		}
	}

	return result;
}

function parseTimeoutSetting(value: unknown, settingName: string): number | undefined {
	const timeoutMs = parseHttpIdleTimeoutMs(value);
	if (timeoutMs !== undefined) {
		return timeoutMs;
	}
	if (value !== undefined) {
		throw new Error(`Invalid ${settingName} setting: ${String(value)}`);
	}
	return undefined;
}

export type SettingsScope = "global" | "project";

export interface SettingsManagerCreateOptions {
	/** null identifies a session without a project. Only global settings apply. */
	projectTrusted?: boolean | null;
}

export interface SettingsStorage {
	withLock(scope: SettingsScope, fn: (current: string | undefined) => string | undefined): void;
	/** Lock before reading, including when the settings file does not exist yet. */
	withWriteLock?(scope: SettingsScope, fn: (current: string | undefined) => string | undefined): void;
}

export interface SettingsError {
	scope: SettingsScope;
	error: Error;
}

function replaceSettingsFileUnderLock(path: string, next: string): void {
	try {
		replaceFileAtomicallySync(path, next);
	} catch (error) {
		try {
			if (existsSync(path) && readFileSync(path, "utf-8") === next) return;
		} catch (reconciliationError) {
			throw new AggregateError(
				[error, reconciliationError],
				"Settings write failed and its published state could not be reconciled",
			);
		}
		throw error;
	}
}

export class FileSettingsStorage implements SettingsStorage {
	private globalSettingsPath: string;
	private projectSettingsPath: string;

	constructor(cwd: string, agentDir: string) {
		const resolvedCwd = resolvePath(cwd);
		const resolvedAgentDir = resolvePath(agentDir);
		this.globalSettingsPath = join(resolvedAgentDir, "settings.json");
		this.projectSettingsPath = join(getProjectConfigDir(resolvedCwd), "settings.json");
	}

	private acquireSettingsLockSync(path: string): () => void {
		return acquireLockSyncWithRetry(() => lockfile.lockSync(path, { realpath: false }), {
			maxAttempts: 10,
			delayMs: 20,
		});
	}

	withLock(scope: SettingsScope, fn: (current: string | undefined) => string | undefined): void {
		const path = scope === "global" ? this.globalSettingsPath : this.projectSettingsPath;
		const dir = dirname(path);

		let release: (() => void) | undefined;
		try {
			// Only create directory and lock if file exists or we need to write
			const fileExists = existsSync(path);
			if (fileExists) {
				release = this.acquireSettingsLockSync(path);
			}
			const current = fileExists ? readFileSync(path, "utf-8") : undefined;
			const next = fn(current);
			if (next !== undefined) {
				// Only create directory when we actually need to write
				if (!existsSync(dir)) {
					mkdirSync(dir, { recursive: true });
				}
				if (!release) {
					release = this.acquireSettingsLockSync(path);
				}
				replaceSettingsFileUnderLock(path, next);
			}
		} finally {
			if (release) {
				release();
			}
		}
	}

	withWriteLock(scope: SettingsScope, fn: (current: string | undefined) => string | undefined): void {
		const path = scope === "global" ? this.globalSettingsPath : this.projectSettingsPath;
		const dir = dirname(path);
		if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

		const release = this.acquireSettingsLockSync(path);
		try {
			const current = existsSync(path) ? readFileSync(path, "utf-8") : undefined;
			const next = fn(current);
			if (next !== undefined) replaceSettingsFileUnderLock(path, next);
		} finally {
			release();
		}
	}
}

export class InMemorySettingsStorage implements SettingsStorage {
	private global: string | undefined;
	private project: string | undefined;

	withLock(scope: SettingsScope, fn: (current: string | undefined) => string | undefined): void {
		const current = scope === "global" ? this.global : this.project;
		const next = fn(current);
		if (next !== undefined) {
			if (scope === "global") {
				this.global = next;
			} else {
				this.project = next;
			}
		}
	}

	withWriteLock(scope: SettingsScope, fn: (current: string | undefined) => string | undefined): void {
		this.withLock(scope, fn);
	}
}

export class SettingsManager {
	private storage: SettingsStorage;
	private globalSettings: Settings;
	private projectSettings: Settings;
	private settings: Settings;
	private projectTrusted: boolean | null;
	private modifiedFields = new Set<keyof Settings>(); // Track global fields modified during session
	private modifiedNestedFields = new Map<keyof Settings, Set<string>>(); // Track global nested field modifications
	private modifiedProjectFields = new Set<keyof Settings>(); // Track project fields modified during session
	private modifiedProjectNestedFields = new Map<keyof Settings, Set<string>>(); // Track project nested field modifications
	private globalSettingsLoadError: Error | null = null; // Track if global settings file had parse errors
	private projectSettingsLoadError: Error | null = null; // Track if project settings file had parse errors
	private writeQueue: Promise<void> = Promise.resolve();
	private errors: SettingsError[];

	private constructor(
		storage: SettingsStorage,
		initialGlobal: Settings,
		initialProject: Settings,
		globalLoadError: Error | null = null,
		projectLoadError: Error | null = null,
		initialErrors: SettingsError[] = [],
		projectTrusted: boolean | null = true,
	) {
		this.storage = storage;
		this.globalSettings = initialGlobal;
		this.projectSettings = initialProject;
		this.projectTrusted = projectTrusted;
		this.globalSettingsLoadError = globalLoadError;
		this.projectSettingsLoadError = projectLoadError;
		this.errors = [...initialErrors];
		this.settings = deepMergeSettings(this.globalSettings, this.projectSettings);
	}

	/** Create a SettingsManager that loads from files */
	static create(
		cwd: string,
		agentDir: string = getAgentDir(),
		options: SettingsManagerCreateOptions = {},
	): SettingsManager {
		const storage = new FileSettingsStorage(cwd, agentDir);
		return SettingsManager.fromStorage(storage, options);
	}

	/** Create a SettingsManager from an arbitrary storage backend */
	static fromStorage(storage: SettingsStorage, options: SettingsManagerCreateOptions = {}): SettingsManager {
		const { projectTrusted = true } = options;
		const globalLoad = SettingsManager.tryLoadFromStorage(storage, "global");
		const projectLoad = SettingsManager.tryLoadFromStorage(storage, "project", projectTrusted === true);
		const initialErrors: SettingsError[] = [];
		if (globalLoad.error) {
			initialErrors.push({ scope: "global", error: globalLoad.error });
		}
		if (projectLoad.error) {
			initialErrors.push({ scope: "project", error: projectLoad.error });
		}

		return new SettingsManager(
			storage,
			globalLoad.settings,
			projectLoad.settings,
			globalLoad.error,
			projectLoad.error,
			initialErrors,
			projectTrusted,
		);
	}

	/** Create an in-memory SettingsManager (no file I/O) */
	static inMemory(settings: Partial<Settings> = {}, options: SettingsManagerCreateOptions = {}): SettingsManager {
		const storage = new InMemorySettingsStorage();
		const initialSettings = SettingsManager.migrateSettings(structuredClone(settings) as Record<string, unknown>);
		storage.withLock("global", () => JSON.stringify(initialSettings, null, 2));
		return SettingsManager.fromStorage(storage, options);
	}

	private static loadFromStorage(storage: SettingsStorage, scope: SettingsScope, projectTrusted = true): Settings {
		if (scope === "project" && !projectTrusted) {
			return {};
		}

		let loaded: Settings = {};
		storage.withLock(scope, (current) => {
			if (!current) return undefined;
			const parsed = JSON.parse(current) as Record<string, unknown>;
			loaded = SettingsManager.migrateSettings(parsed);
			const migrated = JSON.stringify(loaded, null, 2);
			return migrated === current ? undefined : migrated;
		});
		return loaded;
	}

	private static tryLoadFromStorage(
		storage: SettingsStorage,
		scope: SettingsScope,
		projectTrusted = true,
	): { settings: Settings; error: Error | null } {
		try {
			return { settings: SettingsManager.loadFromStorage(storage, scope, projectTrusted), error: null };
		} catch (error) {
			return { settings: {}, error: error as Error };
		}
	}

	/** Migrate old settings format to new format */
	private static migrateSettings(settings: Record<string, unknown>): Settings {
		// Retire the standalone image-description service without changing native model image input.
		delete settings.vision;
		delete settings.visionProvider;
		delete settings.visionModel;

		// Migrate queueMode -> steeringMode
		if ("queueMode" in settings && !("steeringMode" in settings)) {
			settings.steeringMode = settings.queueMode;
			delete settings.queueMode;
		}

		// Migrate legacy websockets boolean -> transport enum
		if (!("transport" in settings) && typeof settings.websockets === "boolean") {
			settings.transport = settings.websockets ? "websocket" : "sse";
			delete settings.websockets;
		}

		// Migrate old skills object format to new array format
		if (
			"skills" in settings &&
			typeof settings.skills === "object" &&
			settings.skills !== null &&
			!Array.isArray(settings.skills)
		) {
			const skillsSettings = settings.skills as {
				enableSkillCommands?: boolean;
				customDirectories?: unknown;
			};
			if (skillsSettings.enableSkillCommands !== undefined && settings.enableSkillCommands === undefined) {
				settings.enableSkillCommands = skillsSettings.enableSkillCommands;
			}
			if (Array.isArray(skillsSettings.customDirectories) && skillsSettings.customDirectories.length > 0) {
				settings.skills = skillsSettings.customDirectories;
			} else {
				delete settings.skills;
			}
		}

		// Retire the legacy facts-engine memory settings; the vault uses BM25 search and
		// pinned context only, with no external memory models.
		delete settings.memoryEngine;
		delete settings.embedding;
		delete settings.rerank;
		delete settings.memoryMigrationNotice;
		delete settings.memoryEmbeddingModel;
		delete settings.memoryRerankModel;

		// Migrate retry.maxDelayMs -> retry.provider.maxRetryDelayMs
		if (
			"retry" in settings &&
			typeof settings.retry === "object" &&
			settings.retry !== null &&
			!Array.isArray(settings.retry)
		) {
			const retrySettings = settings.retry as Record<string, unknown>;
			const providerSettings =
				typeof retrySettings.provider === "object" && retrySettings.provider !== null
					? (retrySettings.provider as Record<string, unknown>)
					: undefined;
			if (
				typeof retrySettings.maxDelayMs === "number" &&
				(providerSettings?.maxRetryDelayMs === undefined || providerSettings?.maxRetryDelayMs === null)
			) {
				retrySettings.provider = {
					...(providerSettings ?? {}),
					maxRetryDelayMs: retrySettings.maxDelayMs,
				};
			}
			delete retrySettings.maxDelayMs;
		}

		return settings as Settings;
	}

	getGlobalSettings(): Settings {
		return structuredClone(this.globalSettings);
	}

	getProjectSettings(): Settings {
		return structuredClone(this.projectSettings);
	}

	getWebSearchSettings(): { enabled: boolean; provider: WebSearchProvider } {
		const value = this.globalSettings.webSearch;
		return {
			enabled: value?.enabled === true,
			provider: isWebSearchProvider(value?.provider) ? value.provider : "brave",
		};
	}

	setWebSearchEnabled(enabled: boolean): void {
		this.globalSettings.webSearch = { ...this.globalSettings.webSearch, enabled };
		this.markModified("webSearch", "enabled");
		this.save();
	}

	setWebSearchProvider(provider: WebSearchProvider): void {
		this.globalSettings.webSearch = { ...this.globalSettings.webSearch, provider };
		this.markModified("webSearch", "provider");
		this.save();
	}

	/**
	 * Effective global permission rules. The first read performs the one-time
	 * migration from the legacy `autoCommandRules`; after that the persisted
	 * array is authoritative, so deleted or disabled defaults never return.
	 * Invalid persisted state throws instead of pretending there are no rules.
	 */
	getPermissionRules(): readonly PermissionRule[] {
		const version = this.globalSettings.permissionRulesVersion;
		if (version !== undefined) {
			if (version !== 1) throw new Error("Unsupported permission rules version");
			if (this.globalSettings.permissionRules === undefined) {
				throw new Error("Permission rules are missing");
			}
			return normalizePermissionRules(this.globalSettings.permissionRules);
		}
		if (this.globalSettings.permissionRules !== undefined) {
			throw new Error("Permission rules are missing their version");
		}
		if (this.globalSettingsLoadError) {
			throw new Error("Permission rules are unavailable because global settings failed to load", {
				cause: this.globalSettingsLoadError,
			});
		}
		return this._loadOrInitializePermissionRules();
	}

	/**
	 * Initialize the versioned rule list under the settings lock. Another
	 * instance may have migrated already, so the persisted version/list always
	 * wins instead of overwriting it from this instance's stale settings.
	 * Local migration state is updated only after the storage call succeeds.
	 */
	private _loadOrInitializePermissionRules(): readonly PermissionRule[] {
		let permissions: readonly PermissionRule[] | undefined;
		this.storage.withLock("global", (current) => {
			const fileSettings = current
				? SettingsManager.migrateSettings(JSON.parse(current) as Record<string, unknown>)
				: {};
			const version = fileSettings.permissionRulesVersion;
			if (version !== undefined) {
				if (version !== 1) throw new Error("Unsupported permission rules version");
				if (fileSettings.permissionRules === undefined) throw new Error("Permission rules are missing");
				permissions = normalizePermissionRules(fileSettings.permissionRules);
				return undefined;
			}
			if (fileSettings.permissionRules !== undefined) {
				throw new Error("Permission rules are missing their version");
			}
			const legacy = normalizeAutoCommandRules(fileSettings.autoCommandRules ?? []);
			const migrated = normalizePermissionRules([
				...createDefaultPermissionRules(),
				...legacy.map((rule, index) => this._legacyPermissionRule(rule, index)),
			]);
			fileSettings.permissionRules = migrated.map((rule) => ({ ...rule }));
			fileSettings.permissionRulesVersion = 1;
			permissions = migrated;
			return JSON.stringify(fileSettings, null, 2);
		});
		if (!permissions) throw new Error("Permission rules are unavailable");
		this.globalSettings.permissionRules = permissions.map((rule) => ({ ...rule }));
		this.globalSettings.permissionRulesVersion = 1;
		this.settings = deepMergeSettings(this.globalSettings, this.projectSettings);
		return permissions;
	}

	private _legacyPermissionRule(rule: AutoCommandRule, index: number): PermissionRule {
		return Object.freeze({
			id: this._uniqueUserIdSet(index),
			kind: "command" as const,
			origin: "user" as const,
			name: rule.command,
			enabled: true,
			modes: Object.freeze(["auto"] as const),
			// Legacy prefixes were never directory scoped, so keep their full
			// ordinary-path and exact-network semantics instead of narrowing them.
			scope: "all" as const,
			directories: Object.freeze([]),
			command: rule.command,
			allowNetwork: rule.allowNetwork,
			...(rule.networkTargets ? { networkTargets: rule.networkTargets } : {}),
		});
	}

	private _uniqueUserIdSet(index: number): string {
		return `user-command-${index + 1}`;
	}

	setPermissionRules(rules: readonly PermissionRule[]): void {
		const normalized = normalizePermissionRules(rules);
		this.globalSettings.permissionRules = normalized.map((rule) => ({ ...rule }));
		this.globalSettings.permissionRulesVersion = 1;
		this.markModified("permissionRules");
		this.markModified("permissionRulesVersion");
		this.save();
	}

	/**
	 * Legacy Auto command allowlist retained for existing callers. It is a view
	 * over enabled user command rules; setters only replace that subset and keep
	 * every default C/T/E enabled or deleted state intact.
	 */
	getAutoCommandRules(): readonly AutoCommandRule[] {
		return this.getPermissionRules()
			.filter((rule) => rule.origin === "user" && rule.kind === "command" && rule.enabled)
			.map((rule) => ({
				command: rule.command!,
				allowNetwork: rule.allowNetwork,
				...(rule.networkTargets ? { networkTargets: rule.networkTargets.map((target) => ({ ...target })) } : {}),
			}));
	}

	setAutoCommandRules(rules: readonly AutoCommandRule[]): void {
		const legacy = normalizeAutoCommandRules(rules);
		const current = this.getPermissionRules();
		const retained = current.filter((rule) => !(rule.origin === "user" && rule.kind === "command"));
		const usedIds = new Set(retained.map((rule) => rule.id));
		const added: PermissionRule[] = legacy.map((rule, index) => {
			let id = `user-command-${index + 1}`;
			let suffix = 1;
			while (usedIds.has(id)) id = `user-command-${index + 1}-${suffix++}`;
			usedIds.add(id);
			return Object.freeze({
				id,
				kind: "command" as const,
				origin: "user" as const,
				name: rule.command,
				enabled: true,
				modes: Object.freeze(["auto"] as const),
				scope: "all" as const,
				directories: Object.freeze([]),
				command: rule.command,
				allowNetwork: rule.allowNetwork,
				...(rule.networkTargets ? { networkTargets: rule.networkTargets } : {}),
			});
		});
		if (added.length > MAX_USER_PERMISSION_RULES || retained.length + added.length > MAX_PERMISSION_RULES) {
			throw new TypeError("too many permission rules");
		}
		this.setPermissionRules([...retained, ...added]);
	}

	/**
	 * Read the independent reviewer profile from the global settings only.
	 * Invalid legacy objects are reported as unconfigured rather than revived.
	 */
	getPermissionReviewerConfig(): PermissionReviewerConfig | undefined {
		return this.getPermissionReviewerView().config ?? undefined;
	}

	getPermissionReviewerStatus(): ReviewerConfigurationStatus {
		return this.getPermissionReviewerView().status;
	}

	/** Read the profile and its configured/invalid/unconfigured status in one strict parse. */
	getPermissionReviewerView(): PermissionReviewerView {
		const value = this.globalSettings.permissionReviewer;
		if (value === undefined || value === null) return { config: null, status: "unconfigured" };
		try {
			return { config: normalizePermissionReviewerConfig(value) ?? null, status: "configured" };
		} catch {
			return { config: null, status: "invalid" };
		}
	}

	setPermissionReviewerConfig(config: PermissionReviewerConfig | null): void {
		const normalized = normalizePermissionReviewerConfig(config);
		if (normalized) this.globalSettings.permissionReviewer = normalized;
		else delete this.globalSettings.permissionReviewer;
		this.markModified("permissionReviewer");
		this.save();
	}

	/** Stage a strictly validated update; the returned closure can only restore its captured previous value. */
	beginPermissionReviewerConfigUpdate(config: PermissionReviewerConfig | null): () => void {
		const previous = structuredClone(this.globalSettings.permissionReviewer);
		this.setPermissionReviewerConfig(config);
		let pending = true;
		return () => {
			if (!pending) return;
			pending = false;
			if (previous === undefined) delete this.globalSettings.permissionReviewer;
			else this.globalSettings.permissionReviewer = previous;
			this.markModified("permissionReviewer");
			this.save();
		};
	}

	getImageGenerationConfig(): ImageGenerationConfig | undefined {
		return this.getImageGenerationView().config ?? undefined;
	}

	getImageGenerationView(): ImageGenerationConfigurationView {
		const value = this.globalSettings.imageGeneration;
		if (value === undefined || value === null) return { config: null, status: "unconfigured" };
		try {
			return { config: normalizeImageGenerationConfig(value) ?? null, status: "configured" };
		} catch {
			return { config: null, status: "invalid" };
		}
	}

	setImageGenerationConfig(config: ImageGenerationConfig | undefined): void {
		const normalized = normalizeImageGenerationConfig(config);
		if (normalized) this.globalSettings.imageGeneration = normalized;
		else delete this.globalSettings.imageGeneration;
		this.markModified("imageGeneration");
		this.save();
	}

	/** Retain the raw previous value so a failed update also preserves invalid legacy settings. */
	beginImageGenerationConfigUpdate(config: ImageGenerationConfig | undefined): () => void {
		const previous = structuredClone(this.globalSettings.imageGeneration);
		this.setImageGenerationConfig(config);
		let pending = true;
		return () => {
			if (!pending) return;
			pending = false;
			if (previous === undefined) delete this.globalSettings.imageGeneration;
			else this.globalSettings.imageGeneration = previous;
			this.markModified("imageGeneration");
			this.save();
		};
	}

	getAutoReviewerEnabled(): boolean {
		return this.globalSettings.autoReviewerEnabled === true;
	}

	setAutoReviewerEnabled(enabled: boolean): void {
		this.globalSettings.autoReviewerEnabled = enabled;
		this.markModified("autoReviewerEnabled");
		this.save();
	}

	getAutoSessionTitleEnabled(): boolean {
		return this.globalSettings.autoSessionTitle !== false;
	}

	setAutoSessionTitleEnabled(enabled: boolean): void {
		this.globalSettings.autoSessionTitle = enabled;
		this.markModified("autoSessionTitle");
		this.save();
	}

	getMcpServers(): Record<string, McpServerSettings> {
		return structuredClone(this.settings.mcpServers ?? {});
	}

	applyMcpServerChanges(scope: SettingsScope, changes: ReadonlyMap<string, McpServerSettings | undefined>): void {
		if (changes.size === 0) return;
		for (const name of changes.keys()) {
			if (!name.trim()) throw new Error("MCP server name must not be empty");
		}
		const apply = (settings: Settings) => {
			const next = { ...(settings.mcpServers ?? {}) };
			for (const [name, server] of changes) {
				if (server) next[name] = structuredClone(server);
				else delete next[name];
			}
			settings.mcpServers = next;
		};
		if (scope === "global") {
			apply(this.globalSettings);
			for (const name of changes.keys()) this.markModified("mcpServers", name);
			this.save();
			return;
		}
		this.assertProjectTrustedForWrite();
		const projectSettings = structuredClone(this.projectSettings);
		apply(projectSettings);
		for (const name of changes.keys()) this.markProjectModified("mcpServers", name);
		this.saveProjectSettings(projectSettings);
	}

	/**
	 * Atomically compare and replace a set of MCP definitions.
	 *
	 * The comparison and write happen under the same storage lock, so another
	 * process cannot commit a stale MCP edit between validation and persistence.
	 */
	async commitMcpServerChanges(
		scope: SettingsScope,
		expected: ReadonlyMap<string, McpServerSettings | undefined>,
		changes: ReadonlyMap<string, McpServerSettings | undefined>,
	): Promise<boolean> {
		if (changes.size === 0) return true;
		if (scope === "project") this.assertProjectTrustedForWrite();
		for (const name of new Set([...expected.keys(), ...changes.keys()])) {
			if (!name.trim()) throw new Error("MCP server name must not be empty");
		}

		await this.flushOrThrow();
		let committed = false;
		const withWriteLock = this.storage.withWriteLock?.bind(this.storage) ?? this.storage.withLock.bind(this.storage);
		try {
			withWriteLock(scope, (current) => {
				const fileSettings = current
					? SettingsManager.migrateSettings(JSON.parse(current) as Record<string, unknown>)
					: {};
				const servers = fileSettings.mcpServers ?? {};
				for (const [name, definition] of expected) {
					if (!isDeepStrictEqual(servers[name], definition)) return undefined;
				}

				const nextServers = { ...servers };
				for (const [name, definition] of changes) {
					if (definition) nextServers[name] = structuredClone(definition);
					else delete nextServers[name];
				}
				fileSettings.mcpServers = nextServers;
				const serialized = JSON.stringify(fileSettings, null, 2);
				committed = true;
				return serialized;
			});
		} catch (error) {
			if (!committed) throw error;
			let published = false;
			try {
				withWriteLock(scope, (current) => {
					const fileSettings = current
						? SettingsManager.migrateSettings(JSON.parse(current) as Record<string, unknown>)
						: {};
					const servers = fileSettings.mcpServers ?? {};
					published = [...changes].every(([name, definition]) => isDeepStrictEqual(servers[name], definition));
					return undefined;
				});
			} catch (reconciliationError) {
				throw new AggregateError(
					[error, reconciliationError],
					"MCP settings commit failed and its published state could not be reconciled",
				);
			}
			if (!published) throw error;
		}

		await this.reload();
		const loadError = this.getLoadError(scope);
		if (loadError) throw loadError;
		return committed;
	}

	getLoadError(scope: SettingsScope): Error | null {
		return scope === "global" ? this.globalSettingsLoadError : this.projectSettingsLoadError;
	}

	setMcpServer(scope: SettingsScope, name: string, server: McpServerSettings): void {
		this.applyMcpServerChanges(scope, new Map([[name, server]]));
	}

	removeMcpServer(scope: SettingsScope, name: string): boolean {
		const source = scope === "global" ? this.globalSettings.mcpServers : this.projectSettings.mcpServers;
		if (!source || !(name in source)) return false;
		this.applyMcpServerChanges(scope, new Map([[name, undefined]]));
		return true;
	}

	isProjectTrusted(): boolean {
		return this.projectTrusted === true;
	}

	assertProjectTrustForSession(): void {
		if (this.projectTrusted === false) throw new Error("Project is not trusted");
	}

	setProjectTrusted(trusted: boolean): void {
		if (this.projectTrusted === null || this.projectTrusted === trusted) {
			return;
		}

		this.projectTrusted = trusted;
		this.modifiedProjectFields.clear();
		this.modifiedProjectNestedFields.clear();

		if (!trusted) {
			this.projectSettings = {};
			this.projectSettingsLoadError = null;
			this.settings = deepMergeSettings(this.globalSettings, this.projectSettings);
			return;
		}

		const projectLoad = SettingsManager.tryLoadFromStorage(this.storage, "project", trusted);
		this.projectSettings = projectLoad.settings;
		this.projectSettingsLoadError = projectLoad.error;
		if (projectLoad.error) {
			this.recordError("project", projectLoad.error);
		}
		this.settings = deepMergeSettings(this.globalSettings, this.projectSettings);
	}

	async reload(): Promise<void> {
		await this.writeQueue;
		const globalLoad = SettingsManager.tryLoadFromStorage(this.storage, "global");
		if (!globalLoad.error) {
			this.globalSettings = globalLoad.settings;
			this.globalSettingsLoadError = null;
		} else {
			this.globalSettingsLoadError = globalLoad.error;
			this.recordError("global", globalLoad.error);
		}

		this.modifiedFields.clear();
		this.modifiedNestedFields.clear();
		this.modifiedProjectFields.clear();
		this.modifiedProjectNestedFields.clear();

		const projectLoad = SettingsManager.tryLoadFromStorage(this.storage, "project", this.isProjectTrusted());
		if (!projectLoad.error) {
			this.projectSettings = projectLoad.settings;
			this.projectSettingsLoadError = null;
		} else {
			this.projectSettingsLoadError = projectLoad.error;
			this.recordError("project", projectLoad.error);
		}

		this.settings = deepMergeSettings(this.globalSettings, this.projectSettings);
	}

	/** Apply additional overrides on top of current settings */
	applyOverrides(overrides: Partial<Settings>): void {
		this.settings = deepMergeSettings(this.settings, overrides);
	}

	/** Mark a global field as modified during this session */
	private markModified(field: keyof Settings, nestedKey?: string): void {
		this.modifiedFields.add(field);
		if (nestedKey) {
			if (!this.modifiedNestedFields.has(field)) {
				this.modifiedNestedFields.set(field, new Set());
			}
			this.modifiedNestedFields.get(field)!.add(nestedKey);
		}
	}

	/** Mark a project field as modified during this session */
	private markProjectModified(field: keyof Settings, nestedKey?: string): void {
		this.modifiedProjectFields.add(field);
		if (nestedKey) {
			if (!this.modifiedProjectNestedFields.has(field)) {
				this.modifiedProjectNestedFields.set(field, new Set());
			}
			this.modifiedProjectNestedFields.get(field)!.add(nestedKey);
		}
	}

	private assertProjectTrustedForWrite(): void {
		if (!this.projectTrusted) {
			throw new Error("Project is not trusted; refusing to write project settings");
		}
	}

	private recordError(scope: SettingsScope, error: unknown): void {
		const normalizedError = error instanceof Error ? error : new Error(String(error));
		this.errors.push({ scope, error: normalizedError });
	}

	private clearModifiedScope(scope: SettingsScope): void {
		if (scope === "global") {
			this.modifiedFields.clear();
			this.modifiedNestedFields.clear();
			return;
		}

		this.modifiedProjectFields.clear();
		this.modifiedProjectNestedFields.clear();
	}

	private enqueueWrite(scope: SettingsScope, task: () => void): void {
		this.writeQueue = this.writeQueue
			.then(() => {
				if (scope === "project") {
					this.assertProjectTrustedForWrite();
				}
				task();
				this.clearModifiedScope(scope);
			})
			.catch((error) => {
				this.recordError(scope, error);
			});
	}

	private cloneModifiedNestedFields(source: Map<keyof Settings, Set<string>>): Map<keyof Settings, Set<string>> {
		const snapshot = new Map<keyof Settings, Set<string>>();
		for (const [key, value] of source.entries()) {
			snapshot.set(key, new Set(value));
		}
		return snapshot;
	}

	private persistScopedSettings(
		scope: SettingsScope,
		snapshotSettings: Settings,
		modifiedFields: Set<keyof Settings>,
		modifiedNestedFields: Map<keyof Settings, Set<string>>,
	): void {
		this.storage.withLock(scope, (current) => {
			const currentFileSettings = current
				? SettingsManager.migrateSettings(JSON.parse(current) as Record<string, unknown>)
				: {};
			const mergedSettings: Settings = { ...currentFileSettings };
			for (const field of modifiedFields) {
				const value = snapshotSettings[field];
				if (modifiedNestedFields.has(field) && typeof value === "object" && value !== null) {
					const nestedModified = modifiedNestedFields.get(field)!;
					const baseNested = (currentFileSettings[field] as Record<string, unknown>) ?? {};
					const inMemoryNested = value as Record<string, unknown>;
					const mergedNested = { ...baseNested };
					for (const nestedKey of nestedModified) {
						mergedNested[nestedKey] = inMemoryNested[nestedKey];
					}
					(mergedSettings as Record<string, unknown>)[field] = mergedNested;
				} else {
					(mergedSettings as Record<string, unknown>)[field] = value;
				}
			}

			return JSON.stringify(mergedSettings, null, 2);
		});
	}

	private save(): void {
		this.settings = deepMergeSettings(this.globalSettings, this.projectSettings);

		if (this.globalSettingsLoadError) {
			return;
		}

		const snapshotGlobalSettings = structuredClone(this.globalSettings);
		const modifiedFields = new Set(this.modifiedFields);
		const modifiedNestedFields = this.cloneModifiedNestedFields(this.modifiedNestedFields);

		this.enqueueWrite("global", () => {
			this.persistScopedSettings("global", snapshotGlobalSettings, modifiedFields, modifiedNestedFields);
		});
	}

	private saveProjectSettings(settings: Settings): void {
		this.assertProjectTrustedForWrite();
		this.projectSettings = structuredClone(settings);
		this.settings = deepMergeSettings(this.globalSettings, this.projectSettings);

		if (this.projectSettingsLoadError) {
			return;
		}

		const snapshotProjectSettings = structuredClone(this.projectSettings);
		const modifiedFields = new Set(this.modifiedProjectFields);
		const modifiedNestedFields = this.cloneModifiedNestedFields(this.modifiedProjectNestedFields);
		this.enqueueWrite("project", () => {
			this.persistScopedSettings("project", snapshotProjectSettings, modifiedFields, modifiedNestedFields);
		});
	}

	private updateProjectSettings(
		field: keyof Settings,
		update: (settings: Settings) => void,
		nestedKey?: string,
	): void {
		this.assertProjectTrustedForWrite();
		const projectSettings = structuredClone(this.projectSettings);
		update(projectSettings);
		this.markProjectModified(field, nestedKey);
		this.saveProjectSettings(projectSettings);
	}

	async flush(): Promise<void> {
		await this.writeQueue;
	}

	async throwPendingWriteError(): Promise<void> {
		await this.writeQueue;
		const [failure] = this.drainErrors();
		if (!failure) return;
		const original = failure.error;
		try {
			await this.reload();
			this.drainErrors();
		} catch (recoveryError) {
			(original as Error & { cause?: unknown }).cause ??= recoveryError;
		}
		throw original;
	}

	async flushOrThrow(): Promise<void> {
		await this.flush();
		await this.throwPendingWriteError();
	}

	drainErrors(): SettingsError[] {
		const drained = [...this.errors];
		this.errors = [];
		return drained;
	}

	getSessionDir(): string | undefined {
		const sessionDir = this.settings.sessionDir;
		return sessionDir ? normalizePath(sessionDir) : sessionDir;
	}

	getDefaultProvider(): string | undefined {
		return this.settings.defaultProvider;
	}

	getDefaultModel(): string | undefined {
		return this.settings.defaultModel;
	}

	setDefaultProvider(provider: string): void {
		this.globalSettings.defaultProvider = provider;
		this.markModified("defaultProvider");
		this.save();
	}

	setDefaultModel(modelId: string): void {
		this.globalSettings.defaultModel = modelId;
		this.markModified("defaultModel");
		this.save();
	}

	setDefaultModelAndProvider(provider: string, modelId: string): void {
		this.globalSettings.defaultProvider = provider;
		this.globalSettings.defaultModel = modelId;
		this.markModified("defaultProvider");
		this.markModified("defaultModel");
		this.save();
	}

	setDefaultModelSettings(
		model: { provider: string; modelId: string } | null,
		thinkingSelection: ThinkingLevel,
	): void {
		if (model) {
			this.globalSettings.defaultProvider = model.provider;
			this.globalSettings.defaultModel = model.modelId;
		} else {
			delete this.globalSettings.defaultProvider;
			delete this.globalSettings.defaultModel;
		}
		this.globalSettings.defaultThinkingLevel = thinkingSelection;
		this.markModified("defaultProvider");
		this.markModified("defaultModel");
		this.markModified("defaultThinkingLevel");
		this.save();
	}

	clearDefaultModelAndProvider(): void {
		delete this.globalSettings.defaultProvider;
		delete this.globalSettings.defaultModel;
		this.markModified("defaultProvider");
		this.markModified("defaultModel");
		this.save();
	}

	getSteeringMode(): "all" | "one-at-a-time" {
		return this.settings.steeringMode || "one-at-a-time";
	}

	setSteeringMode(mode: "all" | "one-at-a-time"): void {
		this.globalSettings.steeringMode = mode;
		this.markModified("steeringMode");
		this.save();
	}

	getFollowUpMode(): "all" | "one-at-a-time" {
		return this.settings.followUpMode || "one-at-a-time";
	}

	setFollowUpMode(mode: "all" | "one-at-a-time"): void {
		this.globalSettings.followUpMode = mode;
		this.markModified("followUpMode");
		this.save();
	}

	getThemeSetting(): string | undefined {
		const value = this.settings.theme;
		if (typeof value === "string") return value;
		return undefined;
	}

	getTheme(): string | undefined {
		const theme = this.getThemeSetting();
		return theme?.includes("/") ? undefined : theme;
	}

	setTheme(theme: string): void {
		this.globalSettings.theme = theme;
		this.markModified("theme");
		this.save();
	}

	getDefaultThinkingLevel(): ThinkingLevel | undefined {
		return this.settings.defaultThinkingLevel;
	}

	setDefaultThinkingLevel(level: ThinkingLevel): void {
		this.globalSettings.defaultThinkingLevel = level;
		this.markModified("defaultThinkingLevel");
		this.save();
	}

	getTransport(): TransportSetting {
		return this.settings.transport ?? "auto";
	}

	setTransport(transport: TransportSetting): void {
		this.globalSettings.transport = transport;
		this.markModified("transport");
		this.save();
	}

	getCompactionEnabled(): boolean {
		return this.settings.compaction?.enabled ?? true;
	}

	setCompactionEnabled(enabled: boolean): void {
		if (!this.globalSettings.compaction) {
			this.globalSettings.compaction = {};
		}
		this.globalSettings.compaction.enabled = enabled;
		this.markModified("compaction", "enabled");
		this.save();
	}

	getCompactionReserveTokens(): number {
		return this.settings.compaction?.reserveTokens ?? 16384;
	}

	getCompactionKeepRecentTokens(): number {
		return this.settings.compaction?.keepRecentTokens ?? 20000;
	}

	getCompactionSettings(): { enabled: boolean; reserveTokens: number; keepRecentTokens: number } {
		return {
			enabled: this.getCompactionEnabled(),
			reserveTokens: this.getCompactionReserveTokens(),
			keepRecentTokens: this.getCompactionKeepRecentTokens(),
		};
	}

	getPromptCacheSettings(): Required<PromptCacheSettings> {
		const value = this.settings.promptCache;
		if (value?.historyAnchors !== undefined && typeof value.historyAnchors !== "boolean") {
			throw new Error("promptCache.historyAnchors must be boolean");
		}
		if (value?.diagnostics !== undefined && typeof value.diagnostics !== "boolean") {
			throw new Error("promptCache.diagnostics must be boolean");
		}
		if (value?.microcompaction !== undefined && !["legacy", "pressure", "off"].includes(value.microcompaction)) {
			throw new Error("Invalid promptCache.microcompaction");
		}
		return {
			historyAnchors: value?.historyAnchors ?? true,
			microcompaction: value?.microcompaction ?? "legacy",
			diagnostics: value?.diagnostics ?? false,
		};
	}

	getBranchSummarySettings(): { reserveTokens: number; skipPrompt: boolean } {
		return {
			reserveTokens: this.settings.branchSummary?.reserveTokens ?? 16384,
			skipPrompt: this.settings.branchSummary?.skipPrompt ?? false,
		};
	}

	getBranchSummarySkipPrompt(): boolean {
		return this.settings.branchSummary?.skipPrompt ?? false;
	}

	getRetryEnabled(): boolean {
		return this.settings.retry?.enabled ?? true;
	}

	setRetryEnabled(enabled: boolean): void {
		if (!this.globalSettings.retry) {
			this.globalSettings.retry = {};
		}
		this.globalSettings.retry.enabled = enabled;
		this.markModified("retry", "enabled");
		this.save();
	}

	getRetrySettings(): { enabled: boolean; maxRetries: number; baseDelayMs: number } {
		return {
			enabled: this.getRetryEnabled(),
			maxRetries: this.settings.retry?.maxRetries ?? 5,
			baseDelayMs: this.settings.retry?.baseDelayMs ?? 2000,
		};
	}

	getHttpIdleTimeoutMs(): number {
		return parseTimeoutSetting(this.settings.httpIdleTimeoutMs, "httpIdleTimeoutMs") ?? DEFAULT_HTTP_IDLE_TIMEOUT_MS;
	}

	setHttpIdleTimeoutMs(timeoutMs: number): void {
		if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
			throw new Error(`Invalid httpIdleTimeoutMs setting: ${String(timeoutMs)}`);
		}
		this.globalSettings.httpIdleTimeoutMs = Math.floor(timeoutMs);
		this.markModified("httpIdleTimeoutMs");
		this.save();
	}

	getProviderRetrySettings(): { timeoutMs?: number; maxRetries?: number; maxRetryDelayMs: number } {
		return {
			timeoutMs: this.settings.retry?.provider?.timeoutMs,
			// Session retries provide one visible, abortable budget. Avoid stacking
			// hidden SDK retries on each attempt unless explicitly configured.
			maxRetries: this.settings.retry?.provider?.maxRetries ?? (this.getRetryEnabled() ? 0 : undefined),
			maxRetryDelayMs: this.settings.retry?.provider?.maxRetryDelayMs ?? 60000,
		};
	}

	getWebSocketConnectTimeoutMs(): number | undefined {
		return parseTimeoutSetting(this.settings.websocketConnectTimeoutMs, "websocketConnectTimeoutMs");
	}

	getHideThinkingBlock(): boolean {
		return this.settings.hideThinkingBlock ?? false;
	}

	getShowCacheMissNotices(): boolean {
		return this.settings.showCacheMissNotices ?? false;
	}

	getExternalEditorCommand(): string | undefined {
		const configuredEditor = this.settings.externalEditor;
		if (typeof configuredEditor === "string" && configuredEditor.trim() !== "") {
			return configuredEditor;
		}
		const environmentEditor = process.env.VISUAL || process.env.EDITOR;
		if (environmentEditor) {
			return environmentEditor;
		}
		return process.platform === "win32" ? "notepad" : "nano";
	}

	setHideThinkingBlock(hide: boolean): void {
		this.globalSettings.hideThinkingBlock = hide;
		this.markModified("hideThinkingBlock");
		this.save();
	}

	setShowCacheMissNotices(show: boolean): void {
		this.globalSettings.showCacheMissNotices = show;
		this.markModified("showCacheMissNotices");
		this.save();
	}

	getShellPath(): string | undefined {
		const shellPath = this.settings.shellPath;
		return shellPath ? normalizePath(shellPath) : shellPath;
	}

	setShellPath(path: string | undefined): void {
		this.globalSettings.shellPath = path;
		this.markModified("shellPath");
		this.save();
	}

	getQuietStartup(): boolean {
		return this.settings.quietStartup ?? false;
	}

	setQuietStartup(quiet: boolean): void {
		this.globalSettings.quietStartup = quiet;
		this.markModified("quietStartup");
		this.save();
	}

	getDefaultProjectTrust(): DefaultProjectTrust {
		const value = this.globalSettings.defaultProjectTrust;
		return value === "always" || value === "never" ? value : "ask";
	}

	setDefaultProjectTrust(defaultProjectTrust: DefaultProjectTrust): void {
		this.globalSettings.defaultProjectTrust = defaultProjectTrust;
		this.markModified("defaultProjectTrust");
		this.save();
	}

	getShellCommandPrefix(): string | undefined {
		return this.settings.shellCommandPrefix;
	}

	setShellCommandPrefix(prefix: string | undefined): void {
		this.globalSettings.shellCommandPrefix = prefix;
		this.markModified("shellCommandPrefix");
		this.save();
	}

	getNpmCommand(): string[] | undefined {
		return this.settings.npmCommand ? [...this.settings.npmCommand] : undefined;
	}

	setNpmCommand(command: string[] | undefined): void {
		this.globalSettings.npmCommand = command ? [...command] : undefined;
		this.markModified("npmCommand");
		this.save();
	}

	getEnableProviderAttribution(): boolean {
		return this.settings.enableProviderAttribution ?? false;
	}

	setEnableProviderAttribution(enabled: boolean): void {
		this.globalSettings.enableProviderAttribution = enabled;
		this.markModified("enableProviderAttribution");
		this.save();
	}

	getEnableAnalytics(): boolean {
		return this.settings.enableAnalytics ?? false;
	}

	getTrackingId(): string | undefined {
		return this.settings.trackingId;
	}

	/** Set the analytics opt-in preference; generates a tracking identifier on first opt-in */
	setEnableAnalytics(enabled: boolean): void {
		this.globalSettings.enableAnalytics = enabled;
		this.markModified("enableAnalytics");
		if (enabled && !this.globalSettings.trackingId) {
			this.globalSettings.trackingId = randomUUID();
			this.markModified("trackingId");
		}
		this.save();
	}

	getPackages(): PackageSource[] {
		return [...(this.settings.packages ?? [])];
	}

	setPackages(packages: PackageSource[]): void {
		this.globalSettings.packages = packages;
		this.markModified("packages");
		this.save();
	}

	setProjectPackages(packages: PackageSource[]): void {
		this.updateProjectSettings("packages", (settings) => {
			settings.packages = packages;
		});
	}

	getExtensionPaths(): string[] {
		return [...(this.settings.extensions ?? [])];
	}

	setExtensionPaths(paths: string[]): void {
		this.globalSettings.extensions = paths;
		this.markModified("extensions");
		this.save();
	}

	setProjectExtensionPaths(paths: string[]): void {
		this.updateProjectSettings("extensions", (settings) => {
			settings.extensions = paths;
		});
	}

	getSkillPaths(): string[] {
		return [...(this.settings.skills ?? [])];
	}

	getDisabledSkills(): ReadonlySet<string> {
		return new Set(this.globalSettings.disabledSkills);
	}

	setSkillEnabled(name: string, enabled: boolean): boolean {
		let changed = false;
		let disabled: string[] = [];
		const withLock = this.storage.withWriteLock?.bind(this.storage) ?? this.storage.withLock.bind(this.storage);
		withLock("global", (current) => {
			const stored = current ? SettingsManager.migrateSettings(JSON.parse(current) as Record<string, unknown>) : {};
			const names = new Set(stored.disabledSkills);
			const wasEnabled = !names.has(name);
			changed = wasEnabled !== enabled;
			if (enabled) names.delete(name);
			else names.add(name);
			disabled = [...names];
			return changed ? JSON.stringify({ ...stored, disabledSkills: disabled }, null, 2) : undefined;
		});
		this.globalSettings.disabledSkills = disabled;
		this.settings = deepMergeSettings(this.globalSettings, this.projectSettings);
		return changed;
	}

	setSkillPaths(paths: string[]): void {
		this.globalSettings.skills = paths;
		this.markModified("skills");
		this.save();
	}

	setProjectSkillPaths(paths: string[]): void {
		this.updateProjectSettings("skills", (settings) => {
			settings.skills = paths;
		});
	}

	getPromptTemplatePaths(): string[] {
		return [...(this.settings.prompts ?? [])];
	}

	setPromptTemplatePaths(paths: string[]): void {
		this.globalSettings.prompts = paths;
		this.markModified("prompts");
		this.save();
	}

	setProjectPromptTemplatePaths(paths: string[]): void {
		this.updateProjectSettings("prompts", (settings) => {
			settings.prompts = paths;
		});
	}

	getThemePaths(): string[] {
		return [...(this.settings.themes ?? [])];
	}

	setThemePaths(paths: string[]): void {
		this.globalSettings.themes = paths;
		this.markModified("themes");
		this.save();
	}

	setProjectThemePaths(paths: string[]): void {
		this.updateProjectSettings("themes", (settings) => {
			settings.themes = paths;
		});
	}

	getEnableSkillCommands(): boolean {
		return this.settings.enableSkillCommands ?? true;
	}

	setEnableSkillCommands(enabled: boolean): void {
		this.globalSettings.enableSkillCommands = enabled;
		this.markModified("enableSkillCommands");
		this.save();
	}

	getAutoMemoryEnabled(): boolean {
		return this.globalSettings.autoMemoryEnabled ?? true;
	}

	setAutoMemoryEnabled(enabled: boolean): void {
		this.globalSettings.autoMemoryEnabled = enabled;
		this.markModified("autoMemoryEnabled");
		this.save();
	}

	/** Vault memory settings (global scope); absent subfields fall back to their defaults. */
	getMemorySettings(): MemorySettings {
		return this.globalSettings.memory ? structuredClone(this.globalSettings.memory) : {};
	}

	setMemorySettings(memory: MemorySettings): void {
		if (memory && Object.keys(memory).length > 0) this.globalSettings.memory = structuredClone(memory);
		else delete this.globalSettings.memory;
		this.markModified("memory");
		this.save();
	}

	getThinkingBudgets(): ThinkingBudgetsSettings | undefined {
		return this.settings.thinkingBudgets;
	}

	getClearOnShrink(): boolean {
		// Settings takes precedence, then env var, then default false
		if (this.settings.terminal?.clearOnShrink !== undefined) {
			return this.settings.terminal.clearOnShrink;
		}
		return getMetisEnv("CLEAR_ON_SHRINK") === "1";
	}

	setClearOnShrink(enabled: boolean): void {
		if (!this.globalSettings.terminal) {
			this.globalSettings.terminal = {};
		}
		this.globalSettings.terminal.clearOnShrink = enabled;
		this.markModified("terminal", "clearOnShrink");
		this.save();
	}

	getShowTerminalProgress(): boolean {
		return this.settings.terminal?.showTerminalProgress ?? false;
	}

	setShowTerminalProgress(enabled: boolean): void {
		if (!this.globalSettings.terminal) {
			this.globalSettings.terminal = {};
		}
		this.globalSettings.terminal.showTerminalProgress = enabled;
		this.markModified("terminal", "showTerminalProgress");
		this.save();
	}

	getEnabledModels(): string[] | undefined {
		return this.settings.enabledModels;
	}

	setEnabledModels(patterns: string[] | undefined): void {
		this.globalSettings.enabledModels = patterns;
		this.markModified("enabledModels");
		this.save();
	}

	getDoubleEscapeAction(): "fork" | "tree" | "none" {
		return this.settings.doubleEscapeAction ?? "tree";
	}

	setDoubleEscapeAction(action: "fork" | "tree" | "none"): void {
		this.globalSettings.doubleEscapeAction = action;
		this.markModified("doubleEscapeAction");
		this.save();
	}

	getTreeFilterMode(): "default" | "no-tools" | "user-only" | "labeled-only" | "all" {
		const mode = this.settings.treeFilterMode;
		const valid = ["default", "no-tools", "user-only", "labeled-only", "all"];
		return mode && valid.includes(mode) ? mode : "default";
	}

	setTreeFilterMode(mode: "default" | "no-tools" | "user-only" | "labeled-only" | "all"): void {
		this.globalSettings.treeFilterMode = mode;
		this.markModified("treeFilterMode");
		this.save();
	}

	getShowHardwareCursor(): boolean {
		return this.settings.showHardwareCursor ?? getMetisEnv("HARDWARE_CURSOR") === "1";
	}

	setShowHardwareCursor(enabled: boolean): void {
		this.globalSettings.showHardwareCursor = enabled;
		this.markModified("showHardwareCursor");
		this.save();
	}

	getEditorPaddingX(): number {
		return this.settings.editorPaddingX ?? 0;
	}

	setEditorPaddingX(padding: number): void {
		this.globalSettings.editorPaddingX = Math.max(0, Math.min(3, Math.floor(padding)));
		this.markModified("editorPaddingX");
		this.save();
	}

	getOutputPad(): 0 | 1 {
		return this.settings.outputPad === 0 ? 0 : 1;
	}

	setOutputPad(padding: 0 | 1): void {
		this.globalSettings.outputPad = padding;
		this.markModified("outputPad");
		this.save();
	}

	getAutocompleteMaxVisible(): number {
		return this.settings.autocompleteMaxVisible ?? 5;
	}

	setAutocompleteMaxVisible(maxVisible: number): void {
		this.globalSettings.autocompleteMaxVisible = Math.max(3, Math.min(20, Math.floor(maxVisible)));
		this.markModified("autocompleteMaxVisible");
		this.save();
	}

	getCodeBlockIndent(): string {
		return this.settings.markdown?.codeBlockIndent ?? "  ";
	}
}
