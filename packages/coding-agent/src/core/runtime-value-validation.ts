export function invalid(message: string): never {
	throw new TypeError(message);
}

export function dataArray(value: unknown, label: string): unknown[] {
	if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) invalid(`${label} must be an array`);
	const keys = Reflect.ownKeys(value);
	if (
		keys.some((key) => {
			if (key === "length") return false;
			if (typeof key !== "string" || !/^(0|[1-9]\d*)$/.test(key)) return true;
			const index = Number(key);
			return !Number.isSafeInteger(index) || index >= value.length || String(index) !== key;
		})
	) {
		invalid(`${label} must not contain extra fields`);
	}
	const result: unknown[] = [];
	for (let index = 0; index < value.length; index += 1) {
		const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
		if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
			invalid(`${label} must be dense and contain only data properties`);
		}
		result.push(descriptor.value);
	}
	return result;
}

export function assertOnlyFields(
	fields: ReadonlyMap<string, unknown>,
	allowed: readonly string[],
	label: string,
): void {
	const allowedFields = new Set(allowed);
	const unknown = [...fields.keys()].filter((key) => !allowedFields.has(key));
	if (unknown.length > 0) invalid(`${label} has unknown field: ${unknown.sort()[0]}`);
}

export function requiredString(fields: ReadonlyMap<string, unknown>, key: string, label: string): string {
	const value = fields.get(key);
	if (typeof value !== "string" || value.length === 0) invalid(`${label}.${key} must be a non-empty string`);
	return value;
}

export function boundedCodeUnits(value: string, maximum: number, label: string): string {
	if (value.length > maximum) invalid(`${label} must not exceed ${maximum} code units`);
	return value;
}

export function finiteNumber(fields: ReadonlyMap<string, unknown>, key: string, label: string): number {
	const value = fields.get(key);
	if (typeof value !== "number" || !Number.isFinite(value)) invalid(`${label}.${key} must be a finite number`);
	return value;
}

export function optionalString(fields: ReadonlyMap<string, unknown>, key: string, label: string): string | undefined {
	if (!fields.has(key)) return undefined;
	return requiredString(fields, key, label);
}
