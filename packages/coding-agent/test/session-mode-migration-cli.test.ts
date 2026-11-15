import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { RpcClient } from "../src/modes/rpc/rpc-client.ts";

it.each(["path", "id", "continue"] as const)("opens a legacy session through the CLI using %s", async (selection) => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "metis-migration-cli-")));
	const agentDir = join(root, "agent");
	const projectDir = join(root, "project");
	const sessionDir = join(root, "custom-sessions");
	for (const directory of [agentDir, projectDir, sessionDir]) mkdirSync(directory);
	const sessionId = "11111111-1111-4111-8111-111111111111";
	const sessionFile = join(sessionDir, `${sessionId}.jsonl`);
	writeFileSync(
		sessionFile,
		`${JSON.stringify({
			type: "session",
			version: 15,
			id: sessionId,
			timestamp: new Date().toISOString(),
			cwd: projectDir,
			cwdOrigin: "user-selected",
			permissionPreset: "auto",
			mode: "chat",
		})}\n`,
	);
	writeFileSync(
		join(agentDir, "models.json"),
		JSON.stringify({
			providers: {
				fixture: {
					baseUrl: "http://127.0.0.1:1/v1",
					apiKey: "fixture-key",
					api: "openai-completions",
					models: [{ id: "fixture", name: "Fixture", contextWindow: 32000, maxTokens: 1024 }],
				},
			},
		}),
	);
	const args =
		selection === "path"
			? ["--session", sessionFile]
			: selection === "id"
				? ["--session-dir", sessionDir, "--session", sessionId]
				: ["--session-dir", sessionDir, "--continue"];
	const client = new RpcClient({
		cliPath: resolve(__dirname, "../src/cli.ts"),
		cwd: projectDir,
		env: {
			METIS_CODING_AGENT_DIR: agentDir,
			METIS_OFFLINE: "1",
			TSX_TSCONFIG_PATH: resolve(__dirname, "../../../tsconfig.json"),
		},
		provider: "fixture",
		model: "fixture",
		args,
		requestTimeoutMs: 10000,
	});
	try {
		await client.start();
		const state = await client.getState();
		expect(state.sessionId).toBe(sessionId);
		expect(state.sessionFile).toBe(sessionFile);
		expect(state.isStreaming).toBe(false);
		expect(JSON.parse(readFileSync(sessionFile, "utf8").split("\n")[0]!)).not.toHaveProperty("mode");
		expect(client.getStderr()).not.toContain("Session migration failed");
	} finally {
		await client.stop();
		rmSync(root, { recursive: true, force: true });
	}
});
