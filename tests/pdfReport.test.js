import test from "node:test";
import assert from "node:assert/strict";
import { extractPdfSummary, parsePdfLayout } from "../src/parsers/pdfReport.js";
import { footer, item, page, pdfPages, pdfSummary, toLines } from "./helpers.js";

const HEADER = (y) => [item("Article number", 48, y), item("Description", 183, y), item("Amount", 485, y)];

test("parses overview, totals and segments while skipping the table of contents", () => {
  const s = pdfSummary();
  assert.equal(s.title, "DEMO_01, Roof A");
  assert.equal(s.roof.heightMm.value, 8000);
  assert.deepEqual(s.module.dimensions, { lengthMm: 1700, widthMm: 1100, thicknessMm: 30 });
  assert.equal(s.panelCount, 11);
  assert.equal(s.ballastUnits, 40);
  assert.equal(s.totalBallastWeightKg, 160);
  assert.deepEqual([...s.bomMap], [["1009113", 6], ["1009137", 1]]);
  assert.equal(s.bomRows[1].optional, true);
  assert.equal(s.segments.length, 2);
  assert.deepEqual(s.visualSkippedPages, [5, 6, 8]);
});

test("reads wrapped descriptions and tables split across pages", () => {
  const p1 = [
    ...footer(1),
    item("Total bill of materials", 46, 740),
    ...HEADER(720),
    item("1009113", 47, 700), item("Wave Stabilizer with a long", 182, 700), item("1,200", 484, 700),
    item("description 3030", 182, 688),
    item("1009123", 47, 670), item("Wave Ballast bracket", 182, 670), item("24", 484, 670)
  ];
  const p2 = [
    ...footer(2),
    ...HEADER(750),
    item("1009147", 47, 730), item("Wave Dual Unit", 182, 730), item("80", 484, 730),
    item("** Discontinued article, will be replaced by 1009163", 48, 710, 8),
    item("Materials", 46, 680),
    ...HEADER(660),
    item("1009999", 47, 640), item("Segment only", 182, 640), item("1", 484, 640)
  ];
  const s = parsePdfLayout(toLines([p1, p2]));
  assert.deepEqual([...s.bomMap], [["1009113", 1200], ["1009123", 24], ["1009147", 80]]);
  assert.equal(s.bomRows[0].description, "Wave Stabilizer with a long description 3030");
});

test("reads vertically centred multi-line rows", () => {
  const p = [
    item("Total bill of materials", 46, 740),
    ...HEADER(720),
    item("First line", 182, 700),
    item("1009113", 47, 694), item("5", 484, 694),
    item("second line", 182, 688),
    item("Third line", 182, 670),
    item("1009123", 47, 664), item("7", 484, 664),
    item("fourth line", 182, 658)
  ];
  const s = parsePdfLayout(toLines([p]));
  assert.deepEqual(s.bomRows.map((r) => [r.description, r.amount]), [["First line second line", 5], ["Third line fourth line", 7]]);
});

test("merges split text fragments", () => {
  const s = parsePdfLayout(toLines([[item("Panel", 48, 700), item("count", 73, 700), item("42", 298, 700)]]));
  assert.equal(s.panelCount, 42);
});

test("handles an empty document", () => {
  const s = parsePdfLayout([[]]);
  assert.equal(s.hasText, false);
  assert.equal(s.bomFound, false);
});

test("extractPdfSummary reports progress and releases the document", async () => {
  const pages = [...pdfPages(), page([["Disclaimer"]])];
  let destroyed = false;
  const lib = {
    getDocument: () => ({
      promise: Promise.resolve({ numPages: pages.length, getPage: async (i) => ({ getTextContent: async () => ({ items: pages[i - 1] }) }) }),
      destroy: async () => (destroyed = true)
    })
  };
  const seen = [];
  const s = await extractPdfSummary(new Blob(["x"]), lib, (done, total) => seen.push([done, total]));
  assert.equal(s.numPages, pages.length);
  assert.deepEqual(seen[0], [0, pages.length]);
  assert.deepEqual(seen.at(-1), [pages.length, pages.length]);
  assert.ok(destroyed);
});
