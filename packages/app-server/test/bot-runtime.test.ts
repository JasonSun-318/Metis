import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSession } from "@metis/coding-agent/host";
import { afterEach, describe, expect, it } from "vitest";
import { AgentSessionRuntimeHost } from "../src/agent-session-runtime-host.ts";
import { BotService } from "../src/bot-service.ts";
import { SessionCatalog } from "../src/session-catalog.ts";

const roots: string[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("Bot main runtime", () => {
	it("uses the bot prompt and basic tools without global resources or memory", async () => {
		const root = mkdtempSync(join(tmpdir(), "metis-bot-runtime-"));
		roots.push(root);
		const agentDir = join(root, "agent");
		const cwd = join(root, "project");
		mkdirSync(agentDir, { recursive: true });
		mkdirSync(cwd, { recursive: true });
		writeFileSync(join(agentDir, "AGENTS.md"), "GLOBAL_CONTEXT_MUST_NOT_APPEAR");
		writeFileSync(join(cwd, "AGENTS.md"), "PROJECT_CONTEXT_MUST_NOT_APPEAR");
		writeFileSync(join(agentDir, "SYSTEM.md"), "GLOBAL_SYSTEM_PROMPT_MUST_NOT_APPEAR");
		mkdirSync(join(agentDir, "skills", "global-test"), { recursive: true });
		writeFileSync(
			join(agentDir, "skills", "global-test", "SKILL.md"),
			"---\nname: global-test\ndescription: Must not load\n---\n\nDo not load.",
		);

		const catalog = new SessionCatalog({ agentDir });
		await catalog.refresh();
		const bots = new BotService({ agentDir, catalog });
		const created = await bots.create({
			requestId: "66666666-6666-4666-8666-666666666666",
			cwd,
			name: "Focused Bot",
			description: "A persistent assistant",
			systemPrompt: "BOT_CUSTOM_INSTRUCTION_MUST_APPEAR",
		});
		const host = new AgentSessionRuntimeHost({ agentDir, bots });
		const opened = await host.open(catalog.get(created.bot.mainSessionId));
		try {
			const session = (opened as unknown as { session: AgentSession }).session;
			expect(session.systemPrompt.startsWith('You are "Focused Bot"')).toBe(true);
			expect(session.systemPrompt).toContain("BOT_CUSTOM_INSTRUCTION_MUST_APPEAR");
			expect(session.systemPrompt).not.toContain("You are Metis, a general-purpose AI agent");
			expect(session.systemPrompt).not.toContain("PROJECT_CONTEXT_MUST_NOT_APPEAR");
			expect(session.systemPrompt).not.toContain("GLOBAL_CONTEXT_MUST_NOT_APPEAR");
			expect(session.systemPrompt).not.toContain("GLOBAL_SYSTEM_PROMPT_MUST_NOT_APPEAR");
			const tools = session.getConfiguredActiveToolNames();
			expect(tools).toContain("read");
			expect(tools).toContain("bash");
			expect(tools).not.toContain("memory_read");
			expect(tools).not.toContain("memory_write");
			expect(tools).not.toContain("memory_search");
			expect((await opened.listSkills()).skills).toEqual([]);
			expect(session.mcp).toBeUndefined();
			expect(opened.getSummary().bot).toEqual({ botId: created.bot.botId, kind: "main" });
			expect(opened.getSummary().useMemory).toBe(false);
			expect(opened.getSummary().contributeMemory).toBe(false);
			expect(tools).toContain("update_bot_profile");
			const updateProfile = session.getToolDefinition("update_bot_profile");
			expect(updateProfile).toBeDefined();
			await updateProfile!.execute(
				"profile-call",
				{
					description: { expected: created.bot.description, value: "Generated review persona" },
					systemPrompt: { expected: created.bot.systemPrompt, value: "NEXT_TURN_BOT_INSTRUCTION" },
				},
				undefined,
				undefined,
				{} as never,
			);
			expect(bots.get(created.bot.botId)).toMatchObject({
				name: "Focused Bot",
				description: "Generated review persona",
				systemPrompt: "NEXT_TURN_BOT_INSTRUCTION",
			});
			expect(session.systemPrompt).not.toContain("NEXT_TURN_BOT_INSTRUCTION");
			(opened as unknown as { refreshBotMainSystemPrompt(): void }).refreshBotMainSystemPrompt();
			expect(session.systemPrompt).toContain("Generated review persona");
			expect(session.systemPrompt).toContain("NEXT_TURN_BOT_INSTRUCTION");
		} finally {
			await opened.close();
		}
	});

	it("does not silently open a bot session without its profile", async () => {
		const root = mkdtempSync(join(tmpdir(), "metis-bot-runtime-missing-"));
		roots.push(root);
		const agentDir = join(root, "agent");
		const cwd = join(root, "project");
		mkdirSync(cwd, { recursive: true });
		const catalog = new SessionCatalog({ agentDir });
		await catalog.refresh();
		const bots = new BotService({ agentDir, catalog });
		const created = await bots.create({
			requestId: "77777777-7777-4777-8777-777777777777",
			cwd,
			name: "Missing Profile Bot",
			description: "",
			systemPrompt: "",
		});
		const host = new AgentSessionRuntimeHost({ agentDir });
		await expect(host.open(catalog.get(created.bot.mainSessionId))).rejects.toMatchObject({ code: "NOT_FOUND" });
	});
});
