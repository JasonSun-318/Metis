import { type ExcelWorkbookView, parseExcelBytes, SpreadsheetTooLargeError } from "../components/preview/excel-grid.ts";

export type SpreadsheetWorkerResult =
	| { readonly workbook: ExcelWorkbookView }
	| { readonly error: string; readonly tooLarge: boolean };

self.onmessage = (event: MessageEvent<{ bytes: Uint8Array; fileName: string }>) => {
	let result: SpreadsheetWorkerResult;
	try {
		result = { workbook: parseExcelBytes(event.data.bytes, event.data.fileName) };
	} catch (cause) {
		result = {
			error: cause instanceof Error ? cause.message : String(cause),
			tooLarge: cause instanceof SpreadsheetTooLargeError,
		};
	}
	self.postMessage(result);
};
