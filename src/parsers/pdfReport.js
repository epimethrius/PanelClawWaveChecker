import { parseNumber, roundingSlack, round } from "./numbers.js";

const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const norm = (s) => clean(s).toLowerCase().replace(/:$/, "");

/** Groups positioned pdf.js text items into lines (top to bottom) made of cells (left to right). */
export function buildLines(items, page = 1) {
  const frags = items
    .filter((it) => typeof it.str === "string" && it.str.trim() && it.transform)
    .map((it) => {
      const h = it.height || Math.abs(it.transform[3]) || 10;
      const x = it.transform[4];
      return { text: it.str, x, y: it.transform[5], h, x2: x + (it.width || it.str.length * h * 0.5) };
    })
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const groups = [];
  for (const f of frags) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(g.y - f.y) <= Math.max(2, Math.min(g.h, f.h) * 0.35)) g.frags.push(f);
    else groups.push({ y: f.y, h: f.h, frags: [f] });
  }

  return groups.map((g) => {
    const cells = [];
    for (const f of g.frags.sort((a, b) => a.x - b.x)) {
      const prev = cells[cells.length - 1];
      const gap = prev ? f.x - prev.x2 : Infinity;
      if (prev && gap < f.h * 0.6) {
        const glue = gap > f.h * 0.12 ? " " : "";
        prev.text = `${prev.text}${glue}${f.text}`;
        prev.x2 = Math.max(prev.x2, f.x2);
      } else {
        cells.push({ x: f.x, x2: f.x2, text: f.text });
      }
    }
    for (const c of cells) c.text = clean(c.text);
    return { page, y: g.y, h: Math.max(...g.frags.map((f) => f.h)), cells, text: cells.map((c) => c.text).join(" ") };
  });
}

function stripFooter(lines, page) {
  const last = lines[lines.length - 1];
  if (!last || last.y > 60) return { lines, footer: null };
  const texts = last.cells.map((c) => c.text);
  const hasPage = texts.includes(String(page));
  const hasDate = texts.some((t) => /^\d{1,4}[-./]\d{1,2}[-./]\d{2,4}$/.test(t));
  if (!hasPage || !(hasDate || texts.length === 1)) return { lines, footer: null };
  const footer = texts.find((t) => t !== String(page) && !/^\d{1,4}[-./]\d{1,2}[-./]\d{2,4}$/.test(t)) ?? null;
  return { lines: lines.slice(0, -1), footer };
}

const isTocEntry = (l) => l.cells.length >= 2 && /^\d{1,4}$/.test(l.cells[l.cells.length - 1].text);

function stripToc(lines) {
  const start = lines.findIndex((l) => /^(table of contents|contents)$/.test(norm(l.text)));
  if (start < 0) return lines;
  let end = start + 1;
  let lastEntryPage = null;
  for (; end < lines.length; end += 1) {
    const l = lines[end];
    if (isTocEntry(l)) {
      lastEntryPage = l.page;
      continue;
    }
    // Wrapped entries keep going only while more entries follow on the same page.
    const next = lines[end + 1];
    if (next && isTocEntry(next) && next.page === l.page && l.cells.length === 1 && l.page === lastEntryPage) continue;
    break;
  }
  return [...lines.slice(0, start), ...lines.slice(end)];
}

// ---------- key/value helpers ----------

const valueOf = (l) => clean(l.cells.slice(1).map((c) => c.text).join(" "));

/** Returns the value printed next to a label: "" when empty, null when the label is absent. */
function lookup(lines, labels) {
  const wanted = labels.map(norm);
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i];
    const label = norm(l.cells[0].text);
    if (wanted.includes(label)) return valueOf(l);

    // Label wrapped over two lines with the value vertically centred between them.
    const mid = lines[i + 1];
    const tail = lines[i + 2];
    if (l.cells.length === 1 && mid && tail && tail.cells.length === 1 && tail.page === l.page) {
      if (wanted.includes(norm(`${l.text} ${tail.text}`)) && mid.cells[0].x > l.cells[0].x + 50) return mid.text;
    }
  }
  return null;
}

const NUM = "([-+]?\\d[\\d.,]*)";

function measure(text, unit) {
  if (!text) return null;
  const m = new RegExp(`^${NUM}\\s*${unit}`, "i").exec(text);
  if (!m) return null;
  const value = parseNumber(m[1]);
  return value === null ? null : { value, slack: roundingSlack(m[1]) };
}

function integer(text) {
  if (!text || !/^\d[\d.,]*$/.test(text)) return null;
  const v = parseNumber(text);
  return Number.isInteger(v) ? v : null;
}

function lengthMm(text) {
  const mm = measure(text, "mm\\b");
  if (mm) return mm;
  const cm = measure(text, "cm\\b");
  if (cm) return { value: round(cm.value * 10), slack: cm.slack * 10 };
  const m = measure(text, "m\\b");
  return m ? { value: round(m.value * 1000), slack: m.slack * 1000 } : null;
}

function weightG(text) {
  const kg = measure(text, "kg\\b");
  if (kg) return { value: round(kg.value * 1000), slack: kg.slack * 1000 };
  return measure(text, "g\\b");
}

function dimensionsMm(text) {
  if (!text) return null;
  const m = new RegExp(`${NUM}\\s*(?:mm)?\\s*[x×*]\\s*${NUM}\\s*(?:mm)?(?:\\s*[x×*]\\s*${NUM})?`, "i").exec(text);
  if (!m) return null;
  return { lengthMm: parseNumber(m[1]), widthMm: parseNumber(m[2]), thicknessMm: m[3] ? parseNumber(m[3]) : null };
}

// ---------- BOM ----------

const CODE_RE = /^(\d{5,10})\s*(\**)$/;
const isHeader = (l) => /article\s*(number|no|nr|code)/i.test(l.text) && /(amount|quantity|qty)/i.test(l.text);
const isBomEnd = (l) =>
  /^\*+/.test(l.text) || /^(number of ballast units|assembly|segment \d+|calculations|materials|disclaimer)$/.test(norm(l.text));

function headerColumns(l) {
  const find = (re) => l.cells.find((c) => re.test(c.text));
  const desc = find(/description/i);
  const amount = find(/amount|quantity|qty/i);
  if (!desc || !amount || desc === amount) return null;
  return { descX: desc.x, amountX: amount.x, amountX2: amount.x2 };
}

/** Splits a table line into code / description / amount using the header columns. */
function splitRow(l, cols) {
  let code = null;
  let stars = "";
  let amount = null;
  const desc = [];
  const cells = l.cells.map((c) => ({ ...c }));

  const first = cells[0];
  const lead = /^(\d{5,10})\s*(\**)(?:\s+(.*))?$/.exec(first.text);
  const inCodeCol = !cols || first.x < cols.descX - 10;
  if (lead && inCodeCol && (CODE_RE.test(first.text) || lead[3])) {
    code = lead[1];
    stars = lead[2];
    cells.shift();
    if (lead[3]) cells.unshift({ x: cols?.descX ?? first.x, x2: first.x2, text: lead[3], merged: true });
  }

  const last = cells[cells.length - 1];
  if (last) {
    const inAmountCol = cols ? last.x2 >= cols.amountX - 5 && last.x >= cols.amountX - 60 : cells.length > 1 || code;
    if (!last.merged && inAmountCol && integer(last.text) !== null) {
      amount = integer(last.text);
      cells.pop();
    } else if (last.merged && code) {
      const m = /^(.*\S)\s+(\d[\d,]*)$/.exec(last.text);
      if (m) {
        last.text = m[1];
        amount = integer(m[2]);
      }
    }
  }
  for (const c of cells) desc.push(c.text);
  return { line: l, code, stars, amount, desc: clean(desc.join(" ")) };
}

function parseBomRows(lines, start) {
  let cols = null;
  const rows = [];
  let prev = lines[start];

  for (let i = start + 1; i < lines.length; i += 1) {
    const l = lines[i];
    if (isBomEnd(l)) break;
    if (isHeader(l)) {
      cols = headerColumns(l) ?? cols;
      prev = l;
      continue;
    }
    const row = splitRow(l, cols);
    if (!row.code) {
      const gap = prev.page === l.page ? prev.y - l.y : 0;
      const inDescCol = cols ? l.cells[0].x >= cols.descX - 10 : false;
      const onlyAmount = row.amount !== null && !row.desc;
      if ((!inDescCol && !onlyAmount) || gap > l.h * 3) {
        if (rows.length) break;
        if (gap > l.h * 4 || l.page !== lines[start].page) break;
        continue;
      }
    }
    rows.push(row);
    prev = l;
  }

  const anchors = rows.filter((r) => r.code);
  const centred = rows.length > 0 && !rows[0].code;
  const dist = (a, b) => (a.line.page === b.line.page ? Math.abs(a.line.y - b.line.y) : Infinity);

  const parts = new Map(anchors.map((a) => [a, [a]]));
  rows.forEach((r, i) => {
    if (r.code) return;
    const before = rows.slice(0, i).reverse().find((x) => x.code);
    const after = rows.slice(i + 1).find((x) => x.code);
    let owner = before ?? after;
    if (centred && before && after) owner = dist(r, after) < dist(r, before) ? after : before;
    if (owner) parts.get(owner).push(r);
  });

  return anchors.map((a) => {
    const group = parts.get(a).sort((x, y) => rows.indexOf(x) - rows.indexOf(y));
    const amount = a.amount ?? group.find((g) => g.amount !== null)?.amount ?? null;
    return {
      code: a.code,
      description: clean(group.map((g) => g.desc).filter(Boolean).join(" ")),
      amount,
      optional: a.stars === "*",
      page: a.line.page
    };
  });
}

function parseBallastUnits(lines, from) {
  const start = lines.findIndex((l, i) => i >= from && l.cells.length === 1 && norm(l.text) === "number of ballast units");
  if (start < 0) return [];
  const entries = [];
  let pending = [];
  let prev = lines[start];
  for (let i = start + 1; i < lines.length; i += 1) {
    const l = lines[i];
    if (/^(assembly|segment \d+|calculations|disclaimer|overview)$/.test(norm(l.text))) break;
    if (l.page !== prev.page && entries.length) break;
    if (l.page === prev.page && prev.y - l.y > l.h * 4) break;
    if (l.h > lines[start].h * 1.2) break;
    prev = l;

    const last = l.cells[l.cells.length - 1];
    const amount = l.cells.length > 1 ? integer(last.text) : null;
    if (amount === null) {
      if (entries.length && !pending.length && !/kg/i.test(l.text)) {
        entries[entries.length - 1].description = clean(`${entries[entries.length - 1].description} ${l.text}`);
      } else {
        pending.push(l.text);
      }
      continue;
    }
    const description = clean([...pending, ...l.cells.slice(0, -1).map((c) => c.text)].join(" "));
    pending = [];
    entries.push({ description, amount });
  }
  return entries.map((e) => {
    const m = new RegExp(`${NUM}\\s*kg`, "i").exec(e.description);
    return { ...e, unitKg: m ? parseNumber(m[1]) : null };
  });
}

// ---------- document ----------

function findIndex(lines, re, from = 0) {
  return lines.findIndex((l, i) => i >= from && l.cells.length === 1 && re.test(norm(l.text)));
}

function parseSegments(lines) {
  const segments = new Map();
  const get = (n) => {
    if (!segments.has(n)) {
      segments.set(n, { number: n, page: null, panelCount: null, powerKw: null, ballastUnits: null, unitKg: null, ballastWeightKg: null });
    }
    return segments.get(n);
  };

  let current = null;
  for (const l of lines) {
    const label = norm(l.cells[0].text);
    let m;
    if (l.cells.length === 1 && (m = /^segment (\d+)$/.exec(label))) {
      current = get(Number(m[1]));
      current.page = l.page;
      continue;
    }
    if (l.cells.length === 1 && (m = /^roof loads for segment (\d+)$/.exec(label))) {
      current = get(Number(m[1]));
      continue;
    }
    if (l.cells.length === 1 && /^(calculations|disclaimer|roof loads|system utili[sz]ation verif\w*( \d+)?)$/.test(label)) {
      current = null;
      continue;
    }
    if (!current || l.cells.length < 2) continue;
    const v = valueOf(l);
    if (label === "panel count") current.panelCount ??= integer(v);
    else if (label === "total power") current.powerKw ??= measure(v, "kwp")?.value ?? null;
    else if (label === "number of ballast units") current.ballastUnits ??= integer(v);
    else if (label === "weight per ballast unit") current.unitKg ??= measure(v, "kg")?.value ?? null;
    else if (label === "total ballast weight") current.ballastWeightKg ??= measure(v, "kg")?.value ?? null;
  }
  return [...segments.values()].sort((a, b) => a.number - b.number);
}

/** Builds the report summary from per-page lines. */
export function parsePdfLayout(pages) {
  let footerTitle = null;
  const all = [];
  pages.forEach((lines, i) => {
    const { lines: body, footer } = stripFooter(lines, i + 1);
    footerTitle ??= footer;
    all.push(...body);
  });
  const lines = stripToc(all);

  let title = footerTitle;
  if (!title) {
    const cover = (pages[0] ?? []).findIndex((l) => norm(l.text) === "project plan");
    if (cover >= 0 && pages[0][cover + 1]) title = pages[0][cover + 1].text;
  }

  const bomStart = findIndex(lines, /^total bill of materials$/);
  const firstSegment = findIndex(lines, /^segment \d+$/);
  const overviewEnd = [bomStart, firstSegment].filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? lines.length;
  const overview = lines.slice(0, overviewEnd);
  const get = (...labels) => lookup(overview, labels);

  const terrain = get("terrain category");
  const bomRows = bomStart >= 0 ? parseBomRows(lines, bomStart) : [];
  const bomMap = new Map();
  for (const r of bomRows) {
    if (r.amount !== null) bomMap.set(r.code, (bomMap.get(r.code) ?? 0) + r.amount);
  }

  const ballastEntries = parseBallastUnits(lines, Math.max(bomStart, 0));
  const segments = parseSegments(lines);
  const unitKg = ballastEntries.find((e) => e.unitKg)?.unitKg ?? segments.find((s) => s.unitKg)?.unitKg ?? null;
  const ballastUnits = ballastEntries.length ? ballastEntries.reduce((s, e) => s + e.amount, 0) : null;

  const loadsStart = findIndex(lines, /^roof loads$/);
  const roofLoads = { ballastWeightKg: null, systemWeightKg: null, panelWeightKg: null, totalWeightKg: null };
  if (loadsStart >= 0) {
    let end = lines.findIndex((l, i) => i > loadsStart && /^(module loads|roof loads for segment|system utili|disclaimer)/.test(norm(l.text)));
    if (end < 0) end = lines.length;
    const loads = lines.slice(loadsStart, end);
    const kg = (label) => measure(lookup(loads, [label]), "kg")?.value ?? null;
    roofLoads.ballastWeightKg = kg("total ballast weight");
    roofLoads.systemWeightKg = kg("total system weight");
    roofLoads.panelWeightKg = kg("total panel weight");
    roofLoads.totalWeightKg = kg("total weight");
  }
  const derivedWeight =
    ballastEntries.length && ballastEntries.every((e) => e.unitKg)
      ? round(ballastEntries.reduce((s, e) => s + e.amount * e.unitKg, 0))
      : null;

  const visualSkippedPages = [
    ...new Set(
      lines
        .filter((l) => l.cells.length === 1 && /^(ballast distribution\b|roof loads for segment \d+$)/.test(norm(l.text)))
        .map((l) => l.page)
    )
  ].sort((a, b) => a - b);

  const altitude = measure(get("altitude above sea level", "altitude"), "m\\b");
  const power = measure(get("total power"), "kwp");

  return {
    numPages: pages.length,
    hasText: all.length > 0,
    title,
    roof: {
      country: get("country"),
      altitudeM: altitude,
      heightMm: lengthMm(get("roof height")),
      parapetHeightMm: lengthMm(get("parapet height")),
      material: get("roofing material", "roof material"),
      terrain
    },
    terrainEmpty: terrain !== null && /^(-|–|—|n\/a)?$/i.test(terrain),
    module: {
      name: get("panel model"),
      dimensions: dimensionsMm(get("panel dimensions")),
      weightG: weightG(get("panel weight")),
      powerWp: measure(get("panel power"), "wp")?.value ?? null
    },
    panelCount: integer(get("panel count")),
    segmentCount: integer(get("segment count")),
    totalPowerKw: power?.value ?? null,
    totalPowerSlack: power?.slack ?? 0,
    bomFound: bomRows.length > 0,
    bomRows,
    bomMap,
    ballastEntries,
    ballastUnits,
    ballastUnitKg: unitKg,
    totalBallastWeightKg: roofLoads.ballastWeightKg ?? derivedWeight,
    roofLoads,
    segments,
    visualSkippedPages
  };
}

export async function extractPdfSummary(file, pdfjsLib, onProgress) {
  const buffer = await file.arrayBuffer();
  const task = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  try {
    const doc = await task.promise;
    const pages = [];
    onProgress?.(0, doc.numPages);
    for (let i = 1; i <= doc.numPages; i += 1) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      pages.push(buildLines(content.items, i));
      page.cleanup?.();
      onProgress?.(i, doc.numPages);
    }
    return parsePdfLayout(pages);
  } finally {
    await task.destroy?.();
  }
}
