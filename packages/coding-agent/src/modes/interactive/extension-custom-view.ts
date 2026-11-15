import type { Component, Container, EditorComponent, OverlayHandle, OverlayOptions, TUI } from "@metis/tui";
import type { KeybindingsManager } from "../../core/keybindings.ts";
import { type Theme, theme } from "./theme/theme.ts";
export async function showExtensionCustom<T>(
	{
		ui,
		editorContainer,
		keybindings,
		getEditor,
	}: {
		readonly ui: TUI;
		readonly editorContainer: Container;
		readonly keybindings: KeybindingsManager;
		readonly getEditor: () => EditorComponent;
	},
	factory: (
		tui: TUI,
		theme: Theme,
		keybindings: KeybindingsManager,
		done: (result: T) => void,
	) => (Component & { dispose?(): void }) | Promise<Component & { dispose?(): void }>,
	options?: {
		overlay?: boolean;
		overlayOptions?: OverlayOptions | (() => OverlayOptions);
		onHandle?: (handle: OverlayHandle) => void;
	},
): Promise<T> {
	const savedText = getEditor().getText();
	const isOverlay = options?.overlay ?? false;

	const restoreEditor = () => {
		editorContainer.clear();
		editorContainer.addChild(getEditor());
		getEditor().setText(savedText);
		ui.setFocus(getEditor());
		ui.requestRender();
	};

	return new Promise((resolve, reject) => {
		let component: Component & { dispose?(): void };
		let closed = false;

		const close = (result: T) => {
			if (closed) return;
			closed = true;
			if (isOverlay) ui.hideOverlay();
			else restoreEditor();
			// Note: both branches above already call requestRender
			resolve(result);
			try {
				component?.dispose?.();
			} catch {
				/* ignore dispose errors */
			}
		};

		Promise.resolve(factory(ui, theme, keybindings, close))
			.then((c) => {
				if (closed) return;
				component = c;
				if (isOverlay) {
					// Resolve overlay options - can be static or dynamic function
					const resolveOptions = (): OverlayOptions | undefined => {
						if (options?.overlayOptions) {
							const opts =
								typeof options.overlayOptions === "function"
									? options.overlayOptions()
									: options.overlayOptions;
							return opts;
						}
						// Fallback: use component's width property if available
						const w = (component as { width?: number }).width;
						return w ? { width: w } : undefined;
					};
					const handle = ui.showOverlay(component, resolveOptions());
					// Expose handle to caller for visibility control
					options?.onHandle?.(handle);
				} else {
					editorContainer.clear();
					editorContainer.addChild(component);
					ui.setFocus(component);
					ui.requestRender();
				}
			})
			.catch((err) => {
				if (closed) return;
				if (!isOverlay) restoreEditor();
				reject(err);
			});
	});
}
