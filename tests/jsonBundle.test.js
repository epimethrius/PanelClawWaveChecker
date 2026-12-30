import test from "node:test";
import assert from "node:assert/strict";
import { parseJsonBundle, parseBallastElement } from "../src/parsers/jsonBundle.js";
import { parseNumber } from "../src/parsers/numbers.js";
import { loadFixture } from "./helpers.js";

test("parseNumber handles common formats and rejects junk", () => {
  assert.equal(parseNumber(12), 12);
  assert.equal(parseNumber("9,596.0"), 9596);
  assert.equal(parseNumber("2,300"), 2300);
  assert.equal(parseNumber("1.234,5"), 1234.5);
  assert.equal(parseNumber("0,5"), 0.5);
  assert.equal(parseNumber("-3.5"), -3.5);
  for (const bad of [null, undefined, "", " ", "abc", "12abc", NaN, Infinity, {}, [], true, "1.2.3"]) {
    assert.equal(parseNumber(bad), null, String(bad));
  }
});

test("parseBallastElement reads material and weight", () => {
  assert.deepEqual(parseBallastElement("CONCRETE_SLAB_4KG"), { raw: "CONCRETE_SLAB_4KG", material: "CONCRETE", weightKg: 4 });
  assert.equal(parseBallastElement("CONCRETE_SLAB_4_5KG").weightKg, 4.5);
  assert.equal(parseBallastElement(""), null);
});

test("normalizes a complete bundle", () => {
  const b = parseJsonBundle(loadFixture());
  assert.equal(b.projectName, "DEMO_01");
  assert.equal(b.reqPanelCount, 11);
  assert.equal(b.roofs[0].request.powerKw, 4.4);
  assert.equal(b.resBallastUnits, 40);
  assert.equal(b.resBallastWeightKg, 160);
  assert.equal(b.items.length, 2);
  assert.equal(b.items[1].optional, true);
  assert.ok(b.roofs[0].zones);
  assert.deepEqual(b.issues, []);
});

test("derives units from weight when distribution is missing", () => {
  const f = loadFixture();
  for (const field of f.resultBallast.roofs[0].ballast) delete field.ballastDistribution;
  assert.equal(parseJsonBundle(f).resBallastUnits, 40);
  assert.equal(parseJsonBundle({ resultBallast: f.resultBallast }).resBallastUnits, null);
});

test("tolerates missing files", () => {
  const b = parseJsonBundle({});
  assert.deepEqual(b.present, { request: false, resultBallast: false, resultZones: false });
  assert.equal(b.roofs.length, 0);
  const only = parseJsonBundle({ resultZones: loadFixture().resultZones });
  assert.equal(only.roofs.length, 1);
  assert.equal(only.roofs[0].request, null);
});

test("pairs multiple roofs by clientReference regardless of order", () => {
  const f = loadFixture();
  const second = structuredClone(f.request.roofs[0]);
  Object.assign(second, { identifier: 1, name: "Roof B" });
  f.request.roofs.push(second);
  const res2 = structuredClone(f.resultBallast.roofs[0]);
  Object.assign(res2, { identifier: 200, clientReference: 1 });
  f.resultBallast.roofs.unshift(res2);
  f.resultZones.unshift({ ...structuredClone(f.resultZones[0]), roofId: 1, clientReference: 1 });

  const b = parseJsonBundle(f);
  assert.equal(b.reqPanelCount, 22);
  assert.equal(b.resBallastUnits, 80);
  assert.equal(b.roofs[0].result.id, "100");
  assert.equal(b.roofs[1].result.id, "200");
  assert.equal(b.roofs[1].zones.index, 0);
});

test("supports legacy top-level items and warnings", () => {
  const b = parseJsonBundle({
    resultBallast: { roofs: [{ ballast: [] }], items: [{ code: 1009113, count: "5" }], warnings: [{ code: "W1", message: "Careful" }] }
  });
  assert.equal(b.items[0].code, "1009113");
  assert.equal(b.items[0].count, 5);
  assert.equal(b.warnings[0].text, "W1: Careful");
});

test("reports malformed data without throwing", () => {
  const b = parseJsonBundle({
    request: { roofs: [null, { height: "tall", fields: [{ panels: "x" }, { panels: [[1, "?"], 7] }] }] },
    resultBallast: { roofs: [{ ballast: [{ ballast: [["oops", 4]] }], items: [{ code: "1" }] }] },
    resultZones: {}
  });
  assert.equal(b.reqPanelCount, 1);
  assert.ok(b.issues.length >= 7);
  assert.doesNotThrow(() => parseJsonBundle({ request: [], resultBallast: 5, resultZones: [null] }));
});
