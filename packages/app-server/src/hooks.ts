import type { ClientParams, ClientResult } from "@metis/app-protocol";
import {
	type DeclarativeHook,
	loadDeclarativeHooks,
	loadEffectiveHooks,
	readPluginSnapshot,
	saveDeclarativeHooks,
} from "@metis/coding-agent/host";
import { AppServerError } from "./session-runtime-host.ts";

/**
 * Manages declarative hooks in the owner’s agent directory.
 */
export class HooksService {
	private readonly agentDir: string;

	private readonly onChanged?: () => void;
	constructor(agentDir: string, onChanged?: () => void) {
		this.onChanged = onChanged;
		this.agentDir = agentDir;
	}

	view(): ClientResult<"hooks/list"> {
		const { hooks, errors } = loadDeclarativeHooks(this.agentDir);
		let pluginHooks: DeclarativeHook[] = [];
		try {
			const snapshot = readPluginSnapshot(this.agentDir);
			pluginHooks = snapshot.hooks.map((h) => ({
				...h.definition,
				pluginOwner: h.owner,
			}));
		} catch {
			// ignore missing or corrupt plugin snapshot
		}
		return { hooks: [...hooks, ...pluginHooks].map(({ env: _env, ...view }) => view), loadErrors: errors };
	}

	upsert(params: ClientParams<"hooks/upsert">): ClientResult<"hooks/list"> {
		if (params.hook.pluginOwner) {
			throw new AppServerError("OPERATION_FAILED");
		}
		try {
			const snapshot = readPluginSnapshot(this.agentDir);
			if (snapshot.hooks.some((h) => h.definition.id === params.hook.id)) {
				throw new AppServerError("OPERATION_FAILED");
			}
		} catch (err) {
			if (err instanceof AppServerError) throw err;
		}
		const { hooks } = loadDeclarativeHooks(this.agentDir);
		const incoming = normalizeHook(params.hook);
		const index = hooks.findIndex((hook) => hook.id === incoming.id);
		if (index >= 0) hooks[index] = { ...incoming, ...(hooks[index]!.env ? { env: hooks[index]!.env } : {}) };
		else hooks.push(incoming);
		try {
			saveDeclarativeHooks(this.agentDir, hooks);
		} catch {
			throw new AppServerError("OPERATION_FAILED");
		}
		this.onChanged?.();
		return this.view();
	}

	copyFrom(agentDir: string, id: string, cwd: string): void {
		const source = loadEffectiveHooks(agentDir, { cwd }).hooks.find((hook) => hook.id === id);
		if (!source) throw new AppServerError("NOT_FOUND");
		const { hooks } = loadDeclarativeHooks(this.agentDir);
		if (hooks.some((hook) => hook.id === id)) throw new AppServerError("CONFLICT");
		const { pluginOwner: _owner, ...copy } = source;
		saveDeclarativeHooks(this.agentDir, [...hooks, copy]);
		this.onChanged?.();
	}

	delete(params: ClientParams<"hooks/delete">): ClientResult<"hooks/list"> {
		try {
			const snapshot = readPluginSnapshot(this.agentDir);
			if (snapshot.hooks.some((h) => h.definition.id === params.id)) {
				throw new AppServerError("OPERATION_FAILED");
			}
		} catch (err) {
			if (err instanceof AppServerError) throw err;
		}
		const { hooks } = loadDeclarativeHooks(this.agentDir);
		const remaining = hooks.filter((hook) => hook.id !== params.id);
		if (remaining.length === hooks.length) {
			throw new AppServerError("NOT_FOUND");
		}
		try {
			saveDeclarativeHooks(this.agentDir, remaining);
		} catch {
			throw new AppServerError("OPERATION_FAILED");
		}
		this.onChanged?.();
		return this.view();
	}
}

/** Drop protocol-only defaults so the persisted file stays minimal and canonical. */
function normalizeHook(hook: ClientParams<"hooks/upsert">["hook"]): DeclarativeHook {
	return {
		id: hook.id,
		name: hook.name,
		enabled: hook.enabled,
		event: hook.event,
		...(hook.matcher !== undefined ? { matcher: hook.matcher } : {}),
		runMode: hook.runMode,
		command: hook.command,
		...(hook.protocol !== undefined ? { protocol: hook.protocol } : {}),
		...(hook.args !== undefined && hook.args.length > 0 ? { args: hook.args } : {}),
		...(hook.timeoutSeconds !== undefined ? { timeoutSeconds: hook.timeoutSeconds } : {}),
		...(hook.statusMessage !== undefined ? { statusMessage: hook.statusMessage } : {}),
		...(hook.metadata !== undefined ? { metadata: hook.metadata } : {}),
	};
}
