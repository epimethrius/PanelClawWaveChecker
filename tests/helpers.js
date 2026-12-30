import fs from "node:fs";
import { buildLines, parsePdfLayout } from "../src/parsers/pdfReport.js";

export const loadFixture = () => JSON.parse(fs.readFileSync(new URL("./fixtures/synthetic.json", import.meta.url), "utf8"));

export const item = (str, x, y, h = 10) => ({ str, transform: [h, 0, 0, h, x, y], width: str.length * h * 0.45, height: h });

/** Rows are arrays of cell texts; columns gives the x of each cell. */
export function page(rows, columns = [48, 298, 485]) {
  return rows.flatMap((row, i) => {
    const y = 750 - i * 18;
    return row.map((text, c) => (text === null ? null : item(text, columns[c], y))).filter(Boolean);
  });
}

export const footer = (n, title = "DEMO_01, Roof A") => [item("01-01-2026", 37, 36, 9), item(title, 248, 36, 9), item(String(n), 550, 36, 9)];

export const toLines = (pages) => pages.map((items, i) => buildLines(items, i + 1));

/** Synthetic report matching tests/fixtures/synthetic.json. */
export function pdfPages(o = {}) {
  const bomCols = [48, 183, 485];
  const kv = (label, key, value) => (o[key] === undefined ? [label, value] : o[key] === null ? [] : [label, o[key]]);
  const pages = [
    [item("Project plan", 300, 400, 40), item(o.title ?? "DEMO_01, Roof A", 300, 350, 20)],
    page([["Table of contents"], ["Overview", "3"], ["Total bill of materials", "4"], ["Number of ballast units", "4"], ["Segment 1", "5"]], [50, 530]),
    page(
      [
        ["Overview"],
        ["Country", "Belgium"],
        kv("Terrain category", "terrain", "II"),
        ["Wind pressure", "700 N/m²"],
        ["Altitude above sea level", "23.0 m"],
        ["Roof specification"],
        ["Roof height", "8.0 m"],
        ["Parapet height", "1.3 m"],
        ["Roofing material", "Bitumen insulated"],
        ["System specification"],
        ["Panel model", "Demo Panel 400"],
        ["Panel dimensions", "1700 mm x 1100 mm x 30 mm"],
        ["Panel weight", "20.0 kg"],
        kv("Panel count", "panels", "11"),
        ["Segment count", "2"],
        ["Panel power", "400 Wp"],
        ["Total power", "4.400 kWp"]
      ].filter((r) => r.length)
    ),
    page(
      [
        ["Complete list of materials"],
        ["Total bill of materials"],
        ["Article number", "Description", "Amount"],
        ["1009113", "Wave Stabilizer 3030", "6"],
        ["1009137*", "Wave Module unlock tool", "1"],
        ["* Optional article"],
        ["Number of ballast units"],
        ["Concrete brick (4.0 kg, 210 × 105 × 80 mm)", null, o.units ?? "40"]
      ],
      bomCols
    ),
    page([["Segment 1"], ["Panel count", "3"], ["Ballast distribution in number of units"], ["Weight per ballast unit", "4.0 kg"], ["Number of ballast units", "10"]]),
    page([["Segment 2"], ["Panel count", "8"], ["Ballast distribution in number of units"], ["Weight per ballast unit", "4.0 kg"], ["Number of ballast units", "30"]]),
    page([["Calculations"], ["Roof loads"], ["Total ballast weight", o.weight ?? "160.0 kg"], ["Total panel weight", "220.0 kg"], ["Module loads"]]),
    page([["Roof loads for segment 1"], ["Total ballast weight", "40.0 kg"], ["Roof loads for segment 2"], ["Total ballast weight", "120.0 kg"]])
  ];
  return pages.map((items, i) => (i === 0 ? items : [...footer(i + 1, o.title), ...items]));
}

export const pdfSummary = (o) => parsePdfLayout(toLines(pdfPages(o)));
