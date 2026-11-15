import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./components/App.tsx";
import { AppErrorBoundary } from "./components/AppErrorBoundary.tsx";
import "./i18n.ts";
import { migrateLegacyDesktopPreferences } from "./preferences-migration.ts";
import { AppStore } from "./store/app-store.ts";
import { applyThemeToDocument, loadTheme } from "./theme.ts";
import { installFocusModality } from "./ui/focus-modality.ts";
import "./styles/tokens.css";
import "./styles/app.css";
import "./styles/transcript-navigation.css";
import "./styles/knowledge.css";
import "./styles/markdown.css";
import "./styles/markdown-embeds.css";
import "katex/dist/katex.min.css";

const preferenceMigrationWarnings = migrateLegacyDesktopPreferences();
installFocusModality();

// Apply the persisted theme before the first paint to avoid a flash.
applyThemeToDocument(loadTheme(localStorage));
document.documentElement.dataset.platform = window.metis.platform;

if (window.metis.isFullScreen) {
	void window.metis.isFullScreen().then((isFull) => {
		if (isFull) document.documentElement.dataset.fullscreen = "true";
		else delete document.documentElement.dataset.fullscreen;
	});
}
if (window.metis.subscribeFullScreen) {
	window.metis.subscribeFullScreen((isFull) => {
		if (isFull) document.documentElement.dataset.fullscreen = "true";
		else delete document.documentElement.dataset.fullscreen;
	});
}

const root = document.getElementById("root");
if (!root) throw new Error("Metis renderer root is missing");

const store = new AppStore();

createRoot(root).render(
	<StrictMode>
		<AppErrorBoundary>
			<App api={window.metis} store={store} startupWarnings={preferenceMigrationWarnings} />
		</AppErrorBoundary>
	</StrictMode>,
);
