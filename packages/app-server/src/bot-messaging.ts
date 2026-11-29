import { MAX_PUBLIC_TEXT_UTF8_BYTES } from "@metis/app-protocol";
import { BotDeliveryWorkers, retryableBotDeliveryError } from "./bot-delivery-workers.ts";
import { BotMailbox } from "./bot-mailbox.ts";
import { type BotDelivery, botMessageForPeer, botMessagePrompt, type SendBotMessage } from "./bot-message.ts";
import type { BotService } from "./bot-service.ts";
import { boundedText } from "./item-projection.ts";
import type { OpenedSessionRuntime } from "./session-runtime-host.ts";

type MailRuntime = Pick<OpenedSessionRuntime, "recordBotMessage" | "receiveBotPrompt">;
type RunInBot = <T>(botId: string, run: (runtime: MailRuntime) => T | Promise<T>) => Promise<T>;

export class BotMessaging {
	readonly mailbox: BotMailbox;
	private readonly workers: BotDeliveryWorkers;

	private readonly runInBot: RunInBot;

	constructor(agentDir: string, bots: BotService, runInBot: RunInBot) {
		this.runInBot = runInBot;
		this.mailbox = new BotMailbox(agentDir, bots);
		this.workers = new BotDeliveryWorkers(
			(key) => this.drain(key),
			(key) => !!this.mailbox.next(key),
		);
	}

	resume(): void {
		for (const id of this.mailbox.pendingRecipients()) this.workers.schedule(id);
	}

	async send(senderId: string, callKey: string, input: SendBotMessage) {
		const deliveries = this.mailbox.enqueue(senderId, callKey, input);
		await this.publish(deliveries);
		return deliveries.map(({ botMessage }) => ({
			recipientBotId: botMessage.recipient.botId,
			messageId: botMessage.messageId,
		}));
	}

	private async publish(deliveries: BotDelivery[]): Promise<void> {
		// Mirror accepted mail immediately, including when a recipient is still working on a previous message.
		try {
			await Promise.all(deliveries.map((delivery) => this.record(delivery)));
		} catch (error) {
			// The durable receipt already exists. A delivery worker will retry any missing transcript entry.
			console.error("Could not publish accepted Bot mail", error);
		}
		for (const delivery of deliveries) this.workers.schedule(delivery.botMessage.recipient.botId);
	}

	private async record(delivery: BotDelivery): Promise<void> {
		const { sender, recipient } = delivery.botMessage;
		await Promise.all(
			[sender, recipient].map(({ botId }) =>
				this.runInBot(botId, (runtime) => {
					if (!runtime.recordBotMessage) throw new Error("This runtime cannot receive Bot messages");
					runtime.recordBotMessage(botMessageForPeer(delivery, botId));
				}),
			),
		);
	}

	private async drain(recipient: string): Promise<void> {
		while (!this.workers.stopping) {
			const delivery = this.mailbox.next(recipient);
			if (!delivery) return;
			let answer: string | undefined;
			try {
				await this.record(delivery);
				if (this.workers.stopping) return;
				const admission = await this.runInBot(recipient, (runtime) => {
					if (!runtime.receiveBotPrompt) throw new Error("This runtime cannot process Bot messages");
					return runtime.receiveBotPrompt({
						requestId: delivery.botMessage.messageId,
						text: botMessagePrompt(delivery),
						customType: "bot_message",
						expectsReply: delivery.botMessage.kind === "request",
					});
				});
				// The session's operation queue stays free while a human turn or another Bot is working.
				if ("busy" in admission) {
					await admission.busy;
					continue;
				}
				answer = await admission.completion;
			} catch (error) {
				if (this.workers.stopping || retryableBotDeliveryError(error)) throw error;
				console.error("Bot could not process the private message", delivery.botMessage.messageId, error);
			}
			if (this.workers.stopping) return;
			const { messageId, kind, sender } = delivery.botMessage;
			if (kind === "request") {
				const text = answer && boundedText(answer, MAX_PUBLIC_TEXT_UTF8_BYTES);
				const replies = this.mailbox.enqueue(
					recipient,
					`return:${messageId}`,
					{
						recipientBotIds: [sender.botId],
						replyToMessageId: messageId,
						text: text || "The Bot could not complete this request.",
					},
					text ? "reply" : "failed",
				);
				await this.publish(replies);
			}
			this.mailbox.complete(messageId);
		}
	}

	stop(): void {
		this.workers.stop();
	}

	async close(): Promise<void> {
		await this.workers.settled();
		this.mailbox.close();
	}
}
