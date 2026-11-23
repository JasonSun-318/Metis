import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("checks source manifests and skips unpacked release artifacts", (t) => {
	const root = mkdtempSync(join(tmpdir(), "metis-dependency-check-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const script = fileURLToPath(new URL("../check-pinned-deps.mjs", import.meta.url));
	const check = () => spawnSync(process.execPath, [script], { cwd: root, encoding: "utf8" });
	const manifest = JSON.stringify({ dependencies: { example: "^1.0.0" } });
	mkdirSync(join(root, "artifacts", "package"), { recursive: true });
	writeFileSync(join(root, "artifacts", "package", "package.json"), manifest);
	assert.equal(check().status, 0);
	mkdirSync(join(root, "packages", "example"), { recursive: true });
	writeFileSync(join(root, "packages", "example", "package.json"), manifest);
	const result = check();
	assert.equal(result.status, 1);
	assert.match(result.stderr, /example must be pinned/);
});
