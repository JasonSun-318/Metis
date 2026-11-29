import { join } from "node:path";
import type { ClientResult } from "@metis/app-protocol";
import { AuthStorage, loadSkillsFromDir, McpConfigurationCoordinator, SettingsManager } from "@metis/coding-agent/host";
import { HooksService } from "./hooks.ts";
import { AppServerError } from "./session-runtime-host.ts";
import { publicSkills, type SkillFileContext } from "./skill-files.ts";

export class BotSkillSettingsWriteError extends AppServerError {
	constructor(cause: unknown) {
		super("OPERATION_FAILED");
		this.cause = cause;
	}
}

export class BotExtensions {
	readonly settingsManager: SettingsManager;
	readonly authStorage: AuthStorage;
	readonly mcpCoordinator: McpConfigurationCoordinator;
	readonly hooks: HooksService;
	revision = 0;

	readonly agentDir: string;
	constructor(agentDir: string) {
		this.agentDir = agentDir;
		this.settingsManager = SettingsManager.create(agentDir, agentDir, { projectTrusted: null });
		this.authStorage = AuthStorage.create(join(agentDir, "mcp-auth.json"));
		this.mcpCoordinator = new McpConfigurationCoordinator({ authStorage: this.authStorage });
		this.hooks = new HooksService(agentDir, () => this.revision++);
	}

	skills(onlyEnabled = false) {
		const result = loadSkillsFromDir({ dir: join(this.agentDir, "skills"), source: "user" });
		if (!onlyEnabled) return result;
		const disabled = this.settingsManager.getDisabledSkills();
		return { ...result, skills: result.skills.filter((skill) => !disabled.has(skill.name)) };
	}

	listSkills(): ClientResult<"skill/list"> {
		const disabled = this.settingsManager.getDisabledSkills();
		return {
			skills: publicSkills(this.skills().skills).skills.map((skill) => ({
				...skill,
				enabled: !disabled.has(skill.name),
			})),
		};
	}

	skillFileContext(): SkillFileContext {
		return {
			agentDir: this.agentDir,
			cwd: null,
			skills: this.skills().skills,
			clearDisabledSkill: (name) => this.persistSkillEnabled(name, true),
		};
	}

	private persistSkillEnabled(name: string, enabled: boolean): boolean {
		try {
			return this.settingsManager.setSkillEnabled(name, enabled);
		} catch (cause) {
			throw new BotSkillSettingsWriteError(cause);
		}
	}

	async setSkillEnabled(name: string, enabled: boolean): Promise<ClientResult<"skill/list">> {
		if (!this.skills().skills.some((skill) => skill.name === name)) throw new AppServerError("NOT_FOUND");
		const changed = this.persistSkillEnabled(name, enabled);
		if (changed) this.revision++;
		return this.listSkills();
	}
}
