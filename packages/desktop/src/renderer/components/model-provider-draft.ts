import type { ModelSettingsProviderView, ModelSettingsView, ThinkingSelectionView } from "@metis/app-protocol";
import type { DiscoveredModel } from "./ModelDiscovery.tsx";
import { type ReasoningRow, reasoningRows } from "./ModelReasoningEditor.tsx";

export interface ProviderDraft {
	readonly provider: string;
	readonly name: string;
	readonly apiKey: string;
	readonly testModelId: string;
}

type CustomProviderApi = "openai-responses" | "openai-completions" | "anthropic-messages";

export interface CustomModelDraft {
	readonly key: string;
	readonly modelId: string;
	readonly name: string;
	readonly contextWindow: number;
	readonly maxOutputTokens: number;
	/** 推理能力来源：自动匹配内置目录、关闭，或按通用 low/medium/high 处理。 */
	readonly reasoningMode: "auto" | "off" | "generic" | "manual";
	readonly reasoningRows: readonly ReasoningRow[];
	/** 服务端解析结果；未保存的新模型为 null。 */
	readonly reasoningSource: "catalog" | "generic" | "off" | "unrecognized" | "manual" | null;
	/** 当前模型可用的思考等级；未保存的草稿按所选模式预览。 */
	readonly thinkingLevels: readonly ThinkingSelectionView[];
	/** 模型是否支持图片输入；保存时映射为 input: ["text", "image"]。 */
	readonly imageInput: boolean;
}

export interface CustomProviderDraft {
	readonly provider: string;
	readonly name: string;
	readonly baseUrl: string;
	readonly api: CustomProviderApi;
	readonly apiKey: string;
	readonly testModelId: string;
	readonly models: CustomModelDraft[];
}

export interface EditorBaseline {
	readonly provider: ProviderDraft | null;
	readonly custom: CustomProviderDraft | null;
	readonly thinking: ThinkingSelectionView;
}

export const DEFAULT_CONTEXT_WINDOW = 128_000;

export const DEFAULT_MAX_OUTPUT_TOKENS = 16_384;

export const PROVIDER_CATALOG_PAGE_SIZE = 8;

export const PROVIDER_SECTIONS = [
	{ value: "connection", label: "Connection" },
	{ value: "models", label: "Models" },
	{ value: "defaults", label: "New task defaults" },
] as const;

export type ProviderSection = (typeof PROVIDER_SECTIONS)[number]["value"];

export const API_FORMATS: readonly { readonly value: CustomProviderApi; readonly label: string }[] = [
	{ value: "openai-responses", label: "OpenAI Responses" },
	{ value: "openai-completions", label: "OpenAI Completions" },
	{ value: "anthropic-messages", label: "Anthropic Messages" },
];

export function customProviderDraft(
	provider: ModelSettingsProviderView | undefined,
	defaultModel: ModelSettingsView["defaultModel"],
): CustomProviderDraft {
	if (provider) {
		return {
			provider: provider.provider,
			name: provider.name,
			baseUrl: provider.baseUrl ?? "",
			api:
				provider.api === "anthropic-messages" || provider.api === "openai-completions"
					? provider.api
					: "openai-responses",
			apiKey: "",
			testModelId:
				defaultModel?.provider === provider.provider ? defaultModel.modelId : (provider.models[0]?.modelId ?? ""),
			models: provider.models.map((model) => ({
				key: crypto.randomUUID(),
				modelId: model.modelId,
				name: model.name,
				contextWindow: model.contextWindow,
				maxOutputTokens: model.maxOutputTokens,
				reasoningMode: model.reasoningMode ?? "auto",
				reasoningRows: reasoningRows(model.thinkingLevelMap),
				reasoningSource: model.reasoningSource,
				thinkingLevels: model.thinkingLevels,
				imageInput: model.imageInput,
			})),
		};
	}
	return {
		provider: "",
		name: "",
		baseUrl: "",
		api: "openai-responses",
		apiKey: "",
		testModelId: "",
		models: [newCustomModelDraft()],
	};
}

export function newCustomModelDraft(discovered?: DiscoveredModel): CustomModelDraft {
	return {
		key: crypto.randomUUID(),
		modelId: discovered?.modelId ?? "",
		name: discovered?.name ?? "",
		contextWindow: discovered?.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
		maxOutputTokens: discovered?.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
		reasoningMode: "off",
		reasoningRows: [],
		reasoningSource: null,
		thinkingLevels: ["off"],
		imageInput: discovered?.imageInput ?? false,
	};
}

export function draftThinkingLevels(model: CustomModelDraft | undefined): readonly ThinkingSelectionView[] {
	if (!model || model.reasoningMode === "off") return ["off"];
	if (model.reasoningMode !== "manual") return model.thinkingLevels;
	return model.reasoningRows.filter((row) => row.value.trim()).map((row) => row.level);
}

export function clampTokenCount(value: number, fallback: number): number {
	if (!Number.isFinite(value) || value <= 0) return fallback;
	return Math.min(10_000_000, Math.max(1, Math.trunc(value)));
}

export function providerDraft(
	provider: ModelSettingsProviderView,
	defaultModel: ModelSettingsView["defaultModel"],
): ProviderDraft {
	return {
		provider: provider.provider,
		name: provider.name,
		apiKey: "",
		testModelId:
			defaultModel?.provider === provider.provider ? defaultModel.modelId : (provider.models[0]?.modelId ?? ""),
	};
}

export const THINKING_LEVELS: readonly ThinkingSelectionView[] = [
	"off",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
];

export function thinkingLevelLabel(level: ThinkingSelectionView): string {
	return level === "off" ? "Off" : level === "xhigh" ? "XHigh" : `${level.charAt(0).toUpperCase()}${level.slice(1)}`;
}
