import test from "node:test";
import assert from "node:assert/strict";
import { parseJsonBundle } from "../src/parsers/jsonBundle.js";
import { reconcileBundle } from "../src/engine/reconcile.js";
import { exportFileName, toJson, toMarkdown } from "../src/report/exportMd.js";
import { loadFixture, pdfSummary } from "./helpers.js";

function report(warning) {
  const f = loadFixture();
  if (warning) f.resultBallast.roofs[0].warnings.push(warning);
  return reconcileBundle(parseJsonBundle(f), pdfSummary());
}

test("Markdown export contains verdict, findings and visual note", () => {
  const md = toMarkdown(report("a|b\nc"), { generatedAt: "2026-01-01" });
  assert.match(md, /WARN/);
  assert.match(md, /WARNINGS_JSON/);
  assert.ok(md.includes("a\\|b c"));
  assert.match(md, /TEXT_ONLY \/ VISUAL_SKIPPED: 5, 6, 8/);
  assert.match(md, /2026-01-01/);
  assert.match(toMarkdown(report()), /Розбіжностей не виявлено/);
});

test("JSON export round-trips", () => {
  const r = report("x");
  assert.deepEqual(JSON.parse(toJson(r)), r);
  assert.equal(exportFileName(r, "json"), "DEMO_01_check_WARN.json");
});
