import test from "node:test";
import assert from "node:assert/strict";
import { parseJsonBundle } from "../src/parsers/jsonBundle.js";
import { reconcileBundle } from "../src/engine/reconcile.js";
import { RULES_CONFIG } from "../src/rules.js";
import { loadFixture, pdfSummary } from "./helpers.js";

function run(mutate = () => {}, pdf = pdfSummary()) {
  const f = loadFixture();
  mutate(f, f.request.roofs[0], f.resultBallast.roofs[0]);
  return reconcileBundle(parseJsonBundle(f), pdf);
}
const codes = (r) => [...new Set(r.findings.map((x) => x.code))];
const statusOf = (r, code) => r.checks.find((c) => c.code === code).status;

test("consistent bundle passes every rule", () => {
  const r = run();
  assert.deepEqual(r.findings, []);
  assert.equal(r.verdict, "PASS");
  assert.ok(r.checks.every((c) => c.status === "PASS"));
  assert.equal(r.summary.visualCheck, "TEXT_ONLY / VISUAL_SKIPPED");
  assert.deepEqual(r, run());
});

test("PROJ_NAME warns once per mismatched prefix and ignores formatting", () => {
  const r = run((f) => {
    f.request.metaData.project.name = "OTHER_02";
  }, pdfSummary({ title: "OTHER_02, Roof A" }));
  assert.equal(r.verdict, "WARN");
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].expected, "OTHER_02");
  assert.equal(r.findings[0].actual, "DEMO_01");

  const ok = run((f) => {
    f.fileNames.pdf = "demo-01_Roof_A_Report (1).pdf";
    f.fileNames.request = "ballastRequest.json";
  });
  assert.equal(ok.verdict, "PASS");
});

test("ROOF_SPEC fails on each mismatched roof value", () => {
  const cases = { country: "GERMANY", altitude: 100, height: 9000, parapetHeight: 500, material: "GRAVEL", ballastElement: "CONCRETE_SLAB_8KG" };
  for (const [key, value] of Object.entries(cases)) {
    const r = run((f, req) => (req[key] = value));
    assert.deepEqual(codes(r), ["ROOF_SPEC"], key);
    assert.equal(r.verdict, "FAIL");
  }
});

test("ROOF_SPEC allows rounding in printed metres", () => {
  assert.equal(run((f, req) => (req.parapetHeight = 1280)).verdict, "PASS");
});

test("ROOF_TERRAIN_MISSING warns on an empty terrain category", () => {
  const r = run(undefined, pdfSummary({ terrain: "" }));
  assert.deepEqual(codes(r), ["ROOF_TERRAIN_MISSING"]);
  assert.equal(r.verdict, "WARN");
});

test("MODULE_SPEC fails on mismatched module values", () => {
  const cases = { name: "Other", length: 1800, width: 1000, thickness: 40, weight: 25000, peakPower: 450 };
  for (const [key, value] of Object.entries(cases)) {
    const r = run((f, req) => (req.solarPanel[key] = value));
    assert.equal(statusOf(r, "MODULE_SPEC"), "FAIL", key);
  }
});

test("PANEL_COUNT fails on total and per-segment differences", () => {
  assert.deepEqual(codes(run(undefined, pdfSummary({ panels: "12" }))), ["PANEL_COUNT"]);
  const pdf = pdfSummary();
  pdf.segments[0].panelCount = 4;
  pdf.segments[1].panelCount = 7;
  const r = run(undefined, pdf);
  assert.equal(r.findings.length, 2);
  assert.deepEqual(codes(r), ["PANEL_COUNT"]);
});

test("BALLAST_FIELDS fails on count and shape mismatches", () => {
  assert.deepEqual(codes(run((f, req, res) => res.ballast.pop(), null)), ["BALLAST_FIELDS"]);
  assert.deepEqual(codes(run((f, req, res) => (res.ballast[1].ballast = [[40]]), null)), ["BALLAST_FIELDS"]);
});

test("BALLAST_TOTAL respects tolerances", () => {
  assert.equal(run(undefined, pdfSummary({ units: "41", weight: "164.0 kg" })).verdict, "PASS");
  const r = run(undefined, pdfSummary({ units: "50", weight: "200.0 kg" }));
  assert.equal(r.verdict, "FAIL");
  assert.deepEqual(codes(r), ["BALLAST_TOTAL"]);
  assert.equal(r.findings[0].expected, 40);
  assert.equal(r.findings[0].actual, 50);
});

test("BOM rules: required fails, optional warns", () => {
  const opt = run((f, req, res) => res.items.push({ code: "1009124", name: "Cable bracket", count: 11, optional: true }));
  assert.equal(opt.verdict, "WARN");
  assert.deepEqual(codes(opt), ["BOM_OPT"]);

  const req = run((f, q, res) => (res.items[0].count = 7));
  assert.equal(req.verdict, "FAIL");
  assert.deepEqual(codes(req), ["BOM_REQ"]);

  assert.deepEqual(codes(run((f, q, res) => res.items.shift())), ["BOM_REQ"]);

  const pdf = { ...pdfSummary(), bomFound: false, bomRows: [], bomMap: new Map() };
  assert.deepEqual(codes(run(undefined, pdf)), ["BOM_REQ"]);
});

test("ZONES_POLY warns on empty or broken polygons", () => {
  assert.deepEqual(codes(run((f) => (f.resultZones[0].edgeZoneLines = []))), ["ZONES_POLY"]);
  assert.deepEqual(codes(run((f) => (f.resultZones[0].noGoAreaLines = [[]]))), ["ZONES_POLY"]);
  assert.deepEqual(codes(run((f) => (f.resultZones = []))), ["ZONES_POLY"]);
});

test("WARNINGS_JSON surfaces generator warnings", () => {
  const r = run((f, q, res) => res.warnings.push("Too windy"));
  assert.equal(r.verdict, "WARN");
  assert.match(r.findings[0].message, /Too windy/);
});

test("missing optional files skip dependent rules", () => {
  const r = run((f) => {
    f.resultZones = null;
    f.resultBallast = null;
  }, null);
  assert.equal(r.verdict, "PASS");
  assert.equal(statusOf(r, "ZONES_POLY"), "SKIPPED");
  assert.equal(statusOf(r, "ROOF_SPEC"), "SKIPPED");

  const noReq = run((f) => (f.request = null));
  assert.equal(noReq.verdict, "PASS");
  assert.equal(statusOf(noReq, "BALLAST_TOTAL"), "PASS");
  assert.equal(reconcileBundle(parseJsonBundle({}), pdfSummary()).verdict, "PASS");
});

test("values absent from the PDF produce one warning", () => {
  const r = run(undefined, pdfSummary({ panels: null }));
  assert.deepEqual(codes(r), ["PDF_INCOMPLETE"]);
});

test("multi-roof bundle is checked against the matching PDF roof", () => {
  const mutate = (f, req, res) => {
    f.request.roofs.unshift({ ...structuredClone(req), identifier: 5, name: "Roof B", country: "FRANCE" });
    f.resultBallast.roofs.push({ ...structuredClone(res), clientReference: 5 });
    f.resultZones.push({ ...structuredClone(f.resultZones[0]), clientReference: 5 });
  };
  const r = run(mutate);
  assert.equal(r.verdict, "PASS");
  assert.equal(r.summary.pdfRoof, "Roof A");

  const unknown = run((f, q, s) => {
    mutate(f, q, s);
    f.fileNames.pdf = "DEMO_01_Report.pdf";
  }, pdfSummary({ title: "DEMO_01" }));
  assert.deepEqual(codes(unknown), ["PDF_INCOMPLETE"]);
});

test("severity comes from configuration", () => {
  const f = loadFixture();
  f.resultBallast.roofs[0].warnings.push("x");
  const config = { ...RULES_CONFIG, severity: { ...RULES_CONFIG.severity, WARNINGS_JSON: "FAIL" } };
  assert.equal(reconcileBundle(parseJsonBundle(f), null, config).verdict, "FAIL");
});
