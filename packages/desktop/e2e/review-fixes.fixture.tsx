import type { QueuedTurnView } from "@metis/app-protocol";
import { useCallback, useState } from "react";
import { createRoot } from "react-dom/client";
import { Composer, type ComposerPrefillRequest } from "../src/renderer/components/Composer.tsx";
import { PluginListPager } from "../src/renderer/components/PluginListPager.tsx";
import { ExcelViewer } from "../src/renderer/components/preview/ExcelViewer.tsx";
import { useQueuedTurnEditing } from "../src/renderer/hooks/use-queued-turn-editing.ts";
import { setLocale } from "../src/renderer/i18n.ts";
import type { MetisDesktopApi } from "../src/shared/desktop-api.ts";
import "../src/renderer/styles/tokens.css";
import "../src/renderer/styles/app.css";

const initial: QueuedTurnView = {
	queueItemId: "queued",
	revision: "1",
	state: "queued",
	text: "Original message",
	attachments: [{ name: "report.pdf", byteLength: 10 }],
};
const row = Array.from({ length: 1024 }, (_, col) => `Column ${col}`).join(",");
const wideBytes = new TextEncoder().encode(Array.from({ length: 150 }, () => row).join("\n"));

function QueueFixture() {
	const [turn, setTurn] = useState(initial);
	const [hasDraft, setHasDraft] = useState(false);
	const [prefillRequest, setPrefill] = useState<ComposerPrefillRequest>();
	const [notice, setNotice] = useState("");
	const [saved, setSaved] = useState("");
	const prefill = useCallback(
		(request: Omit<ComposerPrefillRequest, "id">) =>
			setPrefill((current) => ({ ...request, id: (current?.id ?? 0) + 1 })),
		[],
	);
	const [api] = useState(
		() =>
			({
				updateQueuedTurn: async (input) => {
					const next: QueuedTurnView = {
						...initial,
						text: input.text,
						revision: crypto.randomUUID(),
						state: input.paused ? "paused" : "queued",
					};
					setTurn(next);
					if (!input.paused) setSaved(input.text);
					return { queuedTurn: next };
				},
			}) as Pick<MetisDesktopApi, "updateQueuedTurn">,
	);
	const edit = useQueuedTurnEditing({
		api: api as MetisDesktopApi,
		sessionId: "session",
		turns: [turn],
		ready: true,
		blocked: false,
		hasDraft,
		submit: async (input) => setSaved(input.text),
		prefill,
		onNotice: (message) => setNotice(message ?? ""),
		onClearError: () => setNotice(""),
		onError: (error) => setNotice(String(error)),
	});
	return (
		<section style={{ width: 640, margin: "24px auto" }}>
			<button type="button" onClick={() => void edit.edit(turn)}>
				Edit queued message
			</button>
			<output data-testid="queue-state">{turn.state}</output>
			<output data-testid="saved">{saved}</output>
			<p>{notice}</p>
			<Composer
				appearance="chat"
				disabled={edit.busy}
				running
				queueing
				editingQueued={edit.editing}
				onCancelQueuedEdit={() => void edit.cancel()}
				onDraftChange={setHasDraft}
				prefillRequest={prefillRequest}
				onSubmit={edit.submitComposer}
				onInterrupt={async () => undefined}
			/>
		</section>
	);
}

function App() {
	const [page, setPage] = useState(1);
	const [bytes, setBytes] = useState(wideBytes);
	const mode = new URLSearchParams(location.search).get("mode");
	if (mode === "queue") return <QueueFixture />;
	if (mode === "controls")
		return (
			<div style={{ width: "min(640px, 90vw)", margin: "60px auto" }}>
				<input aria-label="Repository URL" placeholder="https://github.com/owner/repo" />
				<PluginListPager onPage={setPage} page={page} pages={16} total={308} />
			</div>
		);
	return (
		<>
			<button type="button" onClick={() => setBytes(new TextEncoder().encode("Replacement,Value\nnew,42\n"))}>
				Replace workbook
			</button>
			<div style={{ position: "relative", height: "calc(100vh - 48px)", width: "100%" }}>
				<ExcelViewer bytes={bytes} fileName="wide.csv" />
			</div>
		</>
	);
}

document.documentElement.dataset.theme = "dark";
void setLocale(new URLSearchParams(location.search).get("mode") === "controls" ? "zh-CN" : "en").then(() => {
	createRoot(document.getElementById("root")!).render(<App />);
});
