import type { SkillSummaryView } from "@metis/app-protocol";
import { Scroll as createScrollIcon } from "reicon/icons/Scroll";
import { Target as createTargetIcon } from "reicon/icons/Target";

export function createSkillTokenNode(skill: SkillSummaryView, onRemove?: () => void): HTMLElement {
	const span = document.createElement("span");
	span.className = "composer-skill-token";
	span.contentEditable = "false";
	span.setAttribute("data-token-kind", "skill");
	span.setAttribute("data-token-name", skill.name);
	span.setAttribute("aria-label", `Remove skill ${skill.name}`);
	span.setAttribute("role", "button");
	span.tabIndex = -1;

	const icon = document.createElement("span");
	icon.className = "composer-token-icon";
	icon.appendChild(createScrollIcon({ size: 14, attrs: { "aria-hidden": "true", focusable: "false" } }));
	span.appendChild(icon);

	const nameSpan = document.createElement("span");
	nameSpan.className = "composer-token-name";
	nameSpan.textContent = skill.name;
	span.appendChild(nameSpan);

	span.onclick = (e) => {
		e.preventDefault();
		e.stopPropagation();
		span.remove();
		onRemove?.();
	};

	return span;
}

export function createGoalTokenNode(onRemove?: () => void): HTMLElement {
	const span = document.createElement("span");
	span.className = "composer-skill-token composer-goal-token";
	span.contentEditable = "false";
	span.setAttribute("data-token-kind", "goal");
	span.setAttribute("data-token-name", "goal");
	span.setAttribute("aria-label", "Remove goal");
	span.setAttribute("role", "button");
	span.tabIndex = -1;

	const icon = document.createElement("span");
	icon.className = "composer-token-icon";
	icon.appendChild(createTargetIcon({ size: 14, attrs: { "aria-hidden": "true", focusable: "false" } }));
	span.appendChild(icon);

	const nameSpan = document.createElement("span");
	nameSpan.className = "composer-token-name";
	nameSpan.textContent = "goal";
	span.appendChild(nameSpan);

	span.onclick = (e) => {
		e.preventDefault();
		e.stopPropagation();
		span.remove();
		onRemove?.();
	};

	return span;
}

interface ParsedComposerContent {
	readonly rawText: string;
	readonly cleanText: string;
	readonly hasGoalToken: boolean;
	readonly goalObjective: string;
	readonly tokenSkills: readonly string[];
}

export function parseComposerContent(container: HTMLElement | null): ParsedComposerContent {
	if (!container) {
		return { rawText: "", cleanText: "", hasGoalToken: false, goalObjective: "", tokenSkills: [] };
	}

	let cleanText = "";
	let hasGoalToken = false;
	let goalObjective = "";
	const tokenSkills: string[] = [];
	const blockTags = new Set(["DIV", "P", "LI"]);
	const appendText = (text: string) => {
		cleanText += text;
		if (hasGoalToken) goalObjective += text;
	};
	const visit = (node: Node): void => {
		if (node.nodeType === Node.TEXT_NODE) {
			appendText(node.textContent ?? "");
		} else if (node.nodeType === Node.ELEMENT_NODE) {
			const el = node as HTMLElement;
			if (el.tagName === "BR") {
				appendText("\n");
			} else if (el.classList.contains("composer-goal-token") || el.getAttribute("data-token-kind") === "goal") {
				hasGoalToken = true;
			} else if (el.classList.contains("composer-skill-token")) {
				const name = el.getAttribute("data-token-name") ?? el.querySelector(".composer-token-name")?.textContent;
				if (name && name !== "goal") {
					tokenSkills.push(name);
				}
			} else {
				for (const child of Array.from(el.childNodes)) visit(child);
				if (blockTags.has(el.tagName) && !cleanText.endsWith("\n")) appendText("\n");
			}
		}
	};
	for (const node of Array.from(container.childNodes)) visit(node);

	return {
		rawText: container.textContent ?? "",
		cleanText: cleanText.trim(),
		hasGoalToken,
		goalObjective: goalObjective.trim(),
		tokenSkills,
	};
}

export function insertPlainTextAtSelection(container: HTMLElement, text: string): void {
	const textNode = document.createTextNode(text);
	const selection = window.getSelection();
	if (!selection || selection.rangeCount === 0 || !container.contains(selection.getRangeAt(0).startContainer)) {
		container.appendChild(textNode);
		return;
	}

	const range = selection.getRangeAt(0);
	range.deleteContents();
	range.insertNode(textNode);
	range.setStartAfter(textNode);
	range.collapse(true);
	selection.removeAllRanges();
	selection.addRange(range);
}

export function getSlashQueryAtCursor(container: HTMLElement): string | undefined {
	const sel = window.getSelection();
	if (!sel || sel.rangeCount === 0 || !container.contains(sel.getRangeAt(0).startContainer)) {
		const text = (container.textContent ?? "").trim();
		if (text.startsWith("/") && !/\s/u.test(text.slice(1))) {
			return text.slice(1);
		}
		return undefined;
	}

	const range = sel.getRangeAt(0);
	const startNode = range.startContainer;
	if (startNode.nodeType === Node.TEXT_NODE) {
		const textBefore = (startNode.textContent ?? "").slice(0, range.startOffset);
		const lastSlash = textBefore.lastIndexOf("/");
		if (lastSlash !== -1) {
			const query = textBefore.slice(lastSlash + 1);
			if (!/\s/u.test(query)) {
				return query;
			}
		}
	} else if (startNode === container) {
		const text = (container.textContent ?? "").trim();
		if (text.startsWith("/") && !/\s/u.test(text.slice(1))) {
			return text.slice(1);
		}
	}

	return undefined;
}

export function insertTokenAtCursor(container: HTMLElement, tokenNode: HTMLElement) {
	const sel = window.getSelection();
	if (!sel || sel.rangeCount === 0 || !container.contains(sel.getRangeAt(0).startContainer)) {
		container.appendChild(tokenNode);
		const space = document.createTextNode(" ");
		container.appendChild(space);
		const range = document.createRange();
		range.setStartAfter(space);
		range.collapse(true);
		sel?.removeAllRanges();
		sel?.addRange(range);
		container.focus();
		return;
	}

	const range = sel.getRangeAt(0);
	const startNode = range.startContainer;

	if (startNode.nodeType === Node.TEXT_NODE) {
		const text = startNode.textContent ?? "";
		const before = text.slice(0, range.startOffset);
		const after = text.slice(range.startOffset);
		const lastSlash = before.lastIndexOf("/");

		if (lastSlash !== -1 && !/\s/u.test(before.slice(lastSlash + 1))) {
			const textBeforeSlash = before.slice(0, lastSlash);
			const parent = startNode.parentNode ?? container;

			const beforeNode = document.createTextNode(textBeforeSlash);
			const spaceNode = document.createTextNode(" ");
			const afterNode = document.createTextNode(after);

			parent.insertBefore(beforeNode, startNode);
			parent.insertBefore(tokenNode, startNode);
			parent.insertBefore(spaceNode, startNode);
			parent.insertBefore(afterNode, startNode);
			parent.removeChild(startNode);

			const newRange = document.createRange();
			newRange.setStart(spaceNode, spaceNode.length);
			newRange.collapse(true);
			sel.removeAllRanges();
			sel.addRange(newRange);
			container.focus();
			return;
		}
	}

	range.deleteContents();
	range.insertNode(tokenNode);
	const space = document.createTextNode(" ");
	range.setStartAfter(tokenNode);
	range.insertNode(space);
	const newRange = document.createRange();
	newRange.setStart(space, space.length);
	newRange.collapse(true);
	sel.removeAllRanges();
	sel.addRange(newRange);
	container.focus();
}
