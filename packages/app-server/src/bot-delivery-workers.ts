import { AppServerError } from "./session-runtime-host.ts";

export function retryableBotDeliveryError(error: unknown): boolean {
	if (error instanceof AppServerError) return ["BUSY", "OVERLOADED", "SESSION_IN_USE"].includes(error.code);
	if (!(error instanceof Error)) return false;
	if (error.name === "SessionLeaseError") return true;
	// Back pressure from file locks, file descriptors or a full journal volume can clear on retry.
	return (
		"code" in error &&
		["ELOCKED", "EBUSY", "EAGAIN", "EMFILE", "ENFILE", "ENOSPC", "EDQUOT"].includes(String(error.code))
	);
}

/** One drain per destination. A durable queue supplies pending work after retries and restarts. */
export class BotDeliveryWorkers {
	private readonly workers = new Map<string, Promise<void>>();
	private readonly retries = new Map<string, ReturnType<typeof setTimeout>>();
	stopping = false;

	private readonly drain: (key: string) => Promise<void>;
	private readonly hasPending: (key: string) => boolean;

	constructor(drain: (key: string) => Promise<void>, hasPending: (key: string) => boolean) {
		this.drain = drain;
		this.hasPending = hasPending;
	}

	schedule(key: string): void {
		if (this.stopping || this.workers.has(key) || this.retries.has(key)) return;
		const worker = Promise.resolve().then(async () => {
			try {
				while (!this.stopping) {
					await this.drain(key);
					if (this.stopping || !this.hasPending(key)) break;
				}
			} catch (error) {
				if (this.stopping) return;
				console.error("Could not deliver pending Bot message", error);
				const timer = setTimeout(() => {
					this.retries.delete(key);
					this.schedule(key);
				}, 5_000);
				timer.unref();
				this.retries.set(key, timer);
			} finally {
				this.workers.delete(key);
			}
		});
		this.workers.set(key, worker);
	}

	stop(): void {
		this.stopping = true;
		for (const timer of this.retries.values()) clearTimeout(timer);
		this.retries.clear();
	}

	async settled(): Promise<void> {
		await Promise.all(this.workers.values());
	}
}
