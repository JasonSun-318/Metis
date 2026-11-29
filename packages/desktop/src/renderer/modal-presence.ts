import { type RefObject, useSyncExternalStore } from "react";

export const MODAL_SELECTOR = '[aria-modal="true"], dialog[open]';
const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;
let modals: NodeListOf<Element> | null = null;

function nodeContainsModal(node: Node): boolean {
	return node instanceof Element && (node.matches(MODAL_SELECTOR) || node.querySelector(MODAL_SELECTOR) !== null);
}

function refreshModalPresence(): void {
	modals = document.querySelectorAll(MODAL_SELECTOR);
	for (const listener of listeners) listener();
}

function mutationCanChangeModalPresence(records: readonly MutationRecord[]): boolean {
	return records.some(
		(record) =>
			record.type === "attributes" ||
			Array.from(record.addedNodes).some(nodeContainsModal) ||
			Array.from(record.removedNodes).some(nodeContainsModal),
	);
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	if (listeners.size === 1) {
		refreshModalPresence();
		observer = new MutationObserver((records) => {
			if (mutationCanChangeModalPresence(records)) refreshModalPresence();
		});
		observer.observe(document.body, {
			attributeFilter: ["aria-modal", "open"],
			attributes: true,
			childList: true,
			subtree: true,
		});
	}
	return () => {
		listeners.delete(listener);
		if (listeners.size > 0) return;
		observer?.disconnect();
		observer = null;
		modals = null;
	};
}

export function useCoveringModal(anchor: RefObject<HTMLElement | null>): boolean {
	return useSyncExternalStore(
		subscribe,
		() => {
			for (const modal of Array.from(modals ?? document.querySelectorAll(MODAL_SELECTOR))) {
				if (!modal.contains(anchor.current)) return true;
			}
			return false;
		},
		() => false,
	);
}
