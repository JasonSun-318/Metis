import { createHash } from "node:crypto";
import type { AgentTool } from "@metis/agent-core";
import { VERSION } from "../config.ts";
import { normalizePromptGuidelines, normalizePromptSnippet } from "./agent-session-messages.ts";
import { type ExtensionRunner, type ToolDefinition, wrapRegisteredTools } from "./extensions/index.ts";
import type { createMcpToolDefinitions } from "./mcp/index.ts";
import type { ToolProvenance as NormalizedToolProvenance } from "./permissions/types.ts";
import { createSyntheticSourceInfo, type SourceInfo } from "./source-info.ts";
import { assertToolPermissionDescriptor, createToolIdentity } from "./tool-permission-adapter.ts";

export interface ToolDefinitionEntry {
	definition: ToolDefinition;
	sourceInfo: SourceInfo;
	provenance: NormalizedToolProvenance;
	toolIdentity: string;
}

function normalizedToolProvenance(source: string): NormalizedToolProvenance {
	if (source === "builtin") return "builtin";
	if (source === "sdk") return "sdk";
	if (source === "host" || source === "trusted") return "host";
	if (source === "mcp" || source.startsWith("mcp:")) return "mcp";
	return "extension";
}

function toolImplementationVersion(definition: ToolDefinition, sourceInfo: SourceInfo): string {
	const hash = createHash("sha256");
	hash.update(sourceInfo.implementationVersion ?? VERSION);
	hash.update("\0");
	hash.update(JSON.stringify(definition.parameters));
	hash.update("\0");
	hash.update(String(definition.permission.version));
	hash.update("\0");
	hash.update(Function.prototype.toString.call(definition.permission.describe));
	hash.update("\0");
	hash.update(Function.prototype.toString.call(definition.execute));
	if (definition.prepareArguments) {
		hash.update("\0");
		hash.update(Function.prototype.toString.call(definition.prepareArguments));
	}
	return hash.digest("hex");
}

function createToolDefinitionEntry(definition: ToolDefinition, sourceInfo: SourceInfo): ToolDefinitionEntry {
	assertToolPermissionDescriptor(definition);
	const provenance = normalizedToolProvenance(sourceInfo.source);
	const sourceIdentity = sourceInfo.sourceIdentity ?? `${sourceInfo.source}:${sourceInfo.path}`;
	return {
		definition,
		sourceInfo,
		provenance,
		toolIdentity: createToolIdentity({
			provenance,
			sourceIdentity,
			toolName: definition.name,
			implementationVersion: toolImplementationVersion(definition, sourceInfo),
			descriptorVersion: definition.permission.version,
		}),
	};
}

export function prepareSessionTools({
	allowedToolNames,
	excludedToolNames,
	trustedControlTools,
	baseToolDefinitions,
	baseToolDefinitionsOverride,
	workspaceWritePolicy,
	runner,
	customTools,
	hostTools,
	getMemoryToolDefinitions,
	getMcpTools,
}: {
	allowedToolNames: ReadonlySet<string> | undefined;
	excludedToolNames: ReadonlySet<string> | undefined;
	trustedControlTools: ReadonlyMap<string, ToolDefinition>;
	baseToolDefinitions: ReadonlyMap<string, ToolDefinition>;
	baseToolDefinitionsOverride: boolean;
	workspaceWritePolicy: "inherit" | "deny";
	runner: ExtensionRunner;
	customTools: readonly ToolDefinition[];
	hostTools: ReadonlyMap<string, ToolDefinition>;
	getMemoryToolDefinitions: () => ToolDefinition[];
	getMcpTools: () => ReturnType<typeof createMcpToolDefinitions>;
}) {
	const isAllowedTool = (name: string): boolean =>
		trustedControlTools.has(name) ||
		((!allowedToolNames || allowedToolNames.has(name)) && !excludedToolNames?.has(name));
	const isProtectedReadOnlyBuiltin = (name: string): boolean =>
		workspaceWritePolicy === "deny" && baseToolDefinitions.has(name);

	const registeredTools = runner.getAllRegisteredTools();
	const baseToolSource = baseToolDefinitionsOverride ? "sdk" : "builtin";
	const memoryToolDefinitions =
		baseToolSource === "builtin"
			? getMemoryToolDefinitions().filter((definition) => isAllowedTool(definition.name))
			: [];
	const memoryToolSourceInfo = (name: string): SourceInfo =>
		createSyntheticSourceInfo(`<builtin:${name}>`, {
			source: "builtin",
			sourceIdentity: "@metis/coding-agent:builtin",
			implementationVersion: VERSION,
		});
	const allCustomTools = [
		...registeredTools,
		...customTools.map((definition) => {
			const hostOwned = hostTools.get(definition.name) === definition;
			const source = hostOwned ? "host" : "sdk";
			return {
				definition,
				sourceInfo: createSyntheticSourceInfo(`<${source}:${definition.name}>`, {
					source,
					sourceIdentity: `${source}:${definition.name}`,
					implementationVersion: VERSION,
				}),
			};
		}),
	].filter((tool) => isAllowedTool(tool.definition.name) && !isProtectedReadOnlyBuiltin(tool.definition.name));
	const mcpTools = getMcpTools();
	const directMcpTools = mcpTools.direct.filter(
		({ definition }) => isAllowedTool(definition.name) && !isProtectedReadOnlyBuiltin(definition.name),
	);
	const deferredMcpTools = mcpTools.deferred.filter(
		({ definition }) => isAllowedTool(definition.name) && !isProtectedReadOnlyBuiltin(definition.name),
	);
	const mcpToolNames = new Set([
		...directMcpTools.map(({ definition }) => definition.name),
		...deferredMcpTools.map(({ definition }) => definition.name),
	]);
	const deferredMcpNames = new Set(deferredMcpTools.map(({ definition }) => definition.name));
	const definitionRegistry = new Map<string, ToolDefinitionEntry>(
		Array.from(baseToolDefinitions.entries())
			.filter(([name]) => isAllowedTool(name))
			.map(([name, definition]) => {
				const sourceInfo = createSyntheticSourceInfo(`<${baseToolSource}:${name}>`, {
					source: baseToolSource,
					sourceIdentity: `@metis/coding-agent:${baseToolSource}`,
					implementationVersion: VERSION,
				});
				return [name, createToolDefinitionEntry(definition, sourceInfo)];
			}),
	);
	for (const tool of allCustomTools) {
		definitionRegistry.set(tool.definition.name, createToolDefinitionEntry(tool.definition, tool.sourceInfo));
	}
	for (const definition of memoryToolDefinitions) {
		definitionRegistry.set(
			definition.name,
			createToolDefinitionEntry(definition, memoryToolSourceInfo(definition.name)),
		);
	}
	for (const { definition, sourceIdentity, implementationVersion } of directMcpTools) {
		const sourceInfo = createSyntheticSourceInfo(`<mcp:${definition.name}>`, {
			source: "mcp",
			sourceIdentity,
			implementationVersion,
		});
		definitionRegistry.set(definition.name, createToolDefinitionEntry(definition as ToolDefinition, sourceInfo));
	}
	for (const { definition, serverName, sourceIdentity, implementationVersion } of deferredMcpTools) {
		const sourceInfo = createSyntheticSourceInfo(`<mcp:${serverName}:${definition.name}>`, {
			source: `mcp:${serverName}`,
			sourceIdentity,
			implementationVersion,
		});
		definitionRegistry.set(definition.name, createToolDefinitionEntry(definition as ToolDefinition, sourceInfo));
	}

	const toolPromptSnippets = new Map(
		Array.from(definitionRegistry.values())
			.map(({ definition }) => {
				const snippet = normalizePromptSnippet(definition.promptSnippet);
				return snippet ? ([definition.name, snippet] as const) : undefined;
			})
			.filter((entry): entry is readonly [string, string] => entry !== undefined),
	);
	const toolPromptGuidelines = new Map(
		Array.from(definitionRegistry.values())
			.map(({ definition }) => {
				const guidelines = normalizePromptGuidelines(definition.promptGuidelines);
				return guidelines.length > 0 ? ([definition.name, guidelines] as const) : undefined;
			})
			.filter((entry): entry is readonly [string, string[]] => entry !== undefined),
	);

	return {
		isAllowedTool,
		baseToolSource,
		allCustomTools,
		memoryToolDefinitions,
		memoryToolSourceInfo,
		directMcpTools,
		deferredMcpTools,
		mcpToolNames,
		deferredMcpNames,
		definitionRegistry,
		toolPromptSnippets,
		toolPromptGuidelines,
	};
}
export function wrapSessionTools(
	prepared: ReturnType<typeof prepareSessionTools>,
	runner: ExtensionRunner,
	baseToolDefinitions: ReadonlyMap<string, ToolDefinition>,
	trustedControlTools: ReadonlyMap<string, ToolDefinition>,
	authorize: (tool: AgentTool, entry: ToolDefinitionEntry) => AgentTool,
) {
	const {
		isAllowedTool,
		baseToolSource,
		allCustomTools,
		memoryToolDefinitions,
		memoryToolSourceInfo,
		directMcpTools,
		deferredMcpTools,
		definitionRegistry,
	} = prepared;

	const wrappedExtensionTools = wrapRegisteredTools(allCustomTools, runner);
	const wrappedBuiltInTools = wrapRegisteredTools(
		Array.from(baseToolDefinitions.values())
			.filter((definition) => isAllowedTool(definition.name))
			.map((definition) => ({
				definition,
				sourceInfo: createSyntheticSourceInfo(`<${baseToolSource}:${definition.name}>`, {
					source: baseToolSource,
				}),
			})),
		runner,
	);
	const wrappedDirectMcpTools = wrapRegisteredTools(
		directMcpTools.map(({ definition, sourceIdentity, implementationVersion }) => ({
			definition: definition as ToolDefinition,
			sourceInfo: createSyntheticSourceInfo(`<mcp:${definition.name}>`, {
				source: "mcp",
				sourceIdentity,
				implementationVersion,
			}),
		})),
		runner,
	);
	const wrappedDeferredMcpTools = wrapRegisteredTools(
		deferredMcpTools.map(({ definition, serverName, sourceIdentity, implementationVersion }) => ({
			definition: definition as ToolDefinition,
			sourceInfo: createSyntheticSourceInfo(`<mcp:${serverName}:${definition.name}>`, {
				source: `mcp:${serverName}`,
				sourceIdentity,
				implementationVersion,
			}),
		})),
		runner,
	);

	const toolRegistry = new Map(
		wrappedBuiltInTools.map((tool) => {
			const entry = definitionRegistry.get(tool.name);
			if (!entry) throw new Error(`Tool definition is unavailable: ${tool.name}`);
			const guarded = authorize(tool, entry);
			return [guarded.name, guarded] as const;
		}),
	);
	for (const tool of wrappedExtensionTools as AgentTool[]) {
		const entry = definitionRegistry.get(tool.name);
		if (!entry) throw new Error(`Tool definition is unavailable: ${tool.name}`);
		const guarded = authorize(tool, entry);
		toolRegistry.set(guarded.name, guarded);
	}
	const wrappedMemoryTools = wrapRegisteredTools(
		memoryToolDefinitions.map((definition) => ({
			definition,
			sourceInfo: memoryToolSourceInfo(definition.name),
		})),
		runner,
	);
	for (const tool of wrappedMemoryTools as AgentTool[]) {
		const entry = definitionRegistry.get(tool.name);
		if (!entry) throw new Error(`Tool definition is unavailable: ${tool.name}`);
		toolRegistry.set(tool.name, authorize(tool, entry));
	}
	for (const tool of [...wrappedDirectMcpTools, ...wrappedDeferredMcpTools]) {
		const entry = definitionRegistry.get(tool.name);
		if (!entry) throw new Error(`Tool definition is unavailable: ${tool.name}`);
		const guarded = authorize(tool, entry);
		toolRegistry.set(guarded.name, guarded);
	}
	for (const trustedName of ["ask_user", "submit_plan"] as const) {
		const definition = trustedControlTools.get(trustedName);
		if (!definition) continue;
		const sourceInfo = createSyntheticSourceInfo(`<trusted:${trustedName}>`, { source: "trusted" });
		const entry = createToolDefinitionEntry(definition, sourceInfo);
		definitionRegistry.set(trustedName, entry);
		const wrapped = wrapRegisteredTools([{ definition, sourceInfo }], runner)[0] as AgentTool;
		toolRegistry.set(trustedName, authorize(wrapped, entry));
	}

	return { toolRegistry, wrappedExtensionTools, wrappedDirectMcpTools };
}
