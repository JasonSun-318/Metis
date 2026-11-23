import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SHAPE_IDS } from "../packages/bot/src/engine/catalog.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../packages/app-protocol");

async function generatedFile(relativePath, content) {
	const path = resolve(root, relativePath);
	if (process.argv.includes("--check")) {
		if ((await readFile(path, "utf8").catch(() => "")) !== content) {
			console.error(`${relativePath} is stale; run npm run generate --workspace @metis/app-protocol`);
			process.exitCode = 1;
		}
	} else {
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, content, "utf8");
	}
}

// Keep the published wire contract independent of the private rendering package.
await generatedFile("src/generated/bot-shapes.ts", [
	"// Generated from the Metis Bot shape catalog by generate-app-protocol-schema.mjs.",
	'import { Type } from "typebox";',
	"",
	"export const BotShapeSchema = Type.Union([",
	...SHAPE_IDS.map((id) => `\tType.Literal(${JSON.stringify(id)}),`),
	"]);",
	"",
].join("\n"));

const {
	AppProtocolEnvelopeSchema,
	ClientRequestEnvelopeSchema,
	ClientSuccessResponseEnvelopeSchema,
	ConnectionEventsParamsSchema,
	DomainEventSchema,
	HostRequestEnvelopeSchema,
	HostSuccessResponseEnvelopeSchema,
	InteractionResultSchema,
	InteractionViewSchema,
	ItemViewSchema,
	PROTOCOL_VERSION,
	RpcErrorObjectSchema,
	RpcErrorResponseEnvelopeSchema,
	ServerNotificationEnvelopeSchema,
	ServerRequestEnvelopeSchema,
	ServerSuccessResponseEnvelopeSchema,
	SessionSnapshotSchema,
	SessionSummarySchema,
	TurnViewSchema,
} = await import("../packages/app-protocol/src/index.ts");

const document = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: `urn:metis:schemas:app-server:v${PROTOCOL_VERSION}`,
	title: `Metis App-Server Protocol v${PROTOCOL_VERSION}`,
	$ref: "#/$defs/AppProtocolEnvelope",
	$defs: {
		AppProtocolEnvelope: AppProtocolEnvelopeSchema,
		ClientRequestEnvelope: ClientRequestEnvelopeSchema,
		ClientSuccessResponseEnvelope: ClientSuccessResponseEnvelopeSchema,
		ConnectionEventsParams: ConnectionEventsParamsSchema,
		DomainEvent: DomainEventSchema,
		HostRequestEnvelope: HostRequestEnvelopeSchema,
		HostSuccessResponseEnvelope: HostSuccessResponseEnvelopeSchema,
		InteractionResult: InteractionResultSchema,
		InteractionView: InteractionViewSchema,
		ItemView: ItemViewSchema,
		RpcErrorObject: RpcErrorObjectSchema,
		RpcErrorResponseEnvelope: RpcErrorResponseEnvelopeSchema,
		ServerNotificationEnvelope: ServerNotificationEnvelopeSchema,
		ServerRequestEnvelope: ServerRequestEnvelopeSchema,
		ServerSuccessResponseEnvelope: ServerSuccessResponseEnvelopeSchema,
		SessionSnapshot: SessionSnapshotSchema,
		SessionSummary: SessionSummarySchema,
		TurnView: TurnViewSchema,
	},
};

await generatedFile("generated/app-server.schema.json", `${JSON.stringify(document, null, 2)}\n`);
