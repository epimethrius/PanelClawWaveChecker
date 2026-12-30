import { RULES_CONFIG } from "../rules.js";
import { ZONE_KEYS, resolveUnits, sumUnits } from "../parsers/jsonBundle.js";
import { round } from "../parsers/numbers.js";

const MAIN_RULES = [
  "PROJ_NAME",
  "ROOF_SPEC",
  "ROOF_TERRAIN_MISSING",
  "MODULE_SPEC",
  "PANEL_COUNT",
  "BALLAST_FIELDS",
  "BALLAST_TOTAL",
  "BOM_REQ",
  "BOM_OPT",
  "ZONES_POLY",
  "WARNINGS_JSON"
];

const slug = (s) =>
  String(s ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");

const words = (s) =>
  String(s ?? "")
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const within = (a, b, tol) => Math.abs(a - b) <= tol + 1e-6;
const known = (v) => v !== null && v !== undefined && v !== "";

// ---------- naming ----------

const baseName = (name) =>
  name
    .replace(/\.[^.]+$/, "")
    .replace(/\s*\(\d+\)$/, "")
    .trim();

function jsonPrefix(name) {
  const m = /^(.*?)[\s_.-]*ballast[\s_.-]*(request|result)/i.exec(baseName(name));
  return m ? m[1] : "";
}

/** Strips the report suffix and a trailing roof name from a PDF file name. */
function pdfPrefix(name, roofNames) {
  const m = /^(.*?)[\s_.-]*report\b.*$/i.exec(baseName(name));
  if (!m) return "";
  let prefix = m[1];
  for (const roof of roofNames) {
    const target = slug(roof);
    if (!target || !slug(prefix).endsWith(target)) continue;
    for (let i = prefix.length - 1; i >= 0; i -= 1) {
      if (slug(prefix.slice(i)) === target) {
        prefix = prefix.slice(0, i).replace(/[\s_.,-]+$/, "");
        break;
      }
    }
    break;
  }
  return prefix;
}

function splitTitle(title, roofNames) {
  if (!title) return { project: "", roof: "" };
  for (const roof of roofNames) {
    if (roof && title.toLowerCase().endsWith(`, ${roof.toLowerCase()}`)) {
      return { project: title.slice(0, title.length - roof.length - 2).trim(), roof };
    }
  }
  const i = title.lastIndexOf(", ");
  return i < 0 ? { project: title.trim(), roof: "" } : { project: title.slice(0, i).trim(), roof: title.slice(i + 2).trim() };
}

// ---------- roof selection ----------

function selectPdfRoof(roofs, pdf, fileName) {
  if (roofs.length <= 1) return roofs[0] ?? null;
  const names = roofs.map((r) => r.request?.name ?? "").filter(Boolean);
  const { roof: titled } = splitTitle(pdf.title, names);
  const byTitle = roofs.filter((r) => titled && slug(r.request?.name) === slug(titled));
  if (byTitle.length === 1) return byTitle[0];

  const stem = slug(baseName(fileName || "").replace(/[\s_.-]*report\b.*$/i, ""));
  const byFile = roofs
    .filter((r) => slug(r.request?.name) && stem.endsWith(slug(r.request.name)))
    .sort((a, b) => slug(b.request.name).length - slug(a.request.name).length);
  return byFile[0] ?? null;
}

// ---------- field / segment pairing ----------

function pairFields(reqFields, resFields) {
  const used = new Set();
  const byId = new Map(resFields.filter((f) => f.id !== null).map((f) => [f.id, f]));
  return reqFields.map((req, i) => {
    let res = req.id !== null ? byId.get(req.id) : undefined;
    if (!res && (req.id === null || resFields[i]?.id === null)) res = resFields[i];
    if (res && used.has(res)) res = undefined;
    if (res) used.add(res);
    return { req, res: res ?? null };
  });
}

/**
 * The PDF numbers segments in its own order, so segments are matched to fields
 * by their values: exact matches first, then the closest remaining ones.
 */
function pairSegments(fields, segments) {
  const score = (f, s) => {
    let cost = 0;
    if (known(f.panels) && known(s.panelCount)) cost += Math.abs(f.panels - s.panelCount) * 1000;
    if (known(f.units) && known(s.ballastUnits)) cost += Math.abs(f.units - s.ballastUnits);
    else if (known(f.weight) && known(s.ballastWeightKg)) cost += Math.abs(f.weight - s.ballastWeightKg);
    return cost;
  };
  const options = [];
  fields.forEach((f, i) => segments.forEach((s, j) => options.push({ i, j, cost: score(f, s) })));
  options.sort((a, b) => a.cost - b.cost || a.i - b.i || a.j - b.j);
  const usedF = new Set();
  const usedS = new Set();
  const pairs = [];
  for (const o of options) {
    if (usedF.has(o.i) || usedS.has(o.j)) continue;
    usedF.add(o.i);
    usedS.add(o.j);
    pairs.push({ field: fields[o.i], segment: segments[o.j] });
  }
  return pairs.sort((a, b) => a.segment.number - b.segment.number);
}

// ---------- reconciliation ----------

export function reconcileBundle(bundle, pdfSummary = null, config = RULES_CONFIG) {
  const pdf = pdfSummary;
  const tol = config.tolerances;
  const { roofs, present, fileNames, projectName } = bundle;
  const findings = [];
  const evaluated = new Set();
  const missingInPdf = [];

  const add = (code, message, expected, actual, source) => {
    evaluated.add(code);
    findings.push({ code, status: config.severity[code] ?? "WARN", message, expected: expected ?? null, actual: actual ?? null, source });
  };
  const check = (code, ok, ...rest) => {
    evaluated.add(code);
    if (!ok) add(code, ...rest);
  };

  const multi = roofs.length > 1;
  const tag = (roof) => (multi ? `[${roof.label}] ` : "");

  for (const issue of bundle.issues) add("JSON_INVALID", issue.message, null, null, issue.path);

  // PROJ_NAME
  const roofNames = roofs.map((r) => r.request?.name).filter(Boolean);
  const title = splitTitle(pdf?.title, roofNames);
  if (title.roof && !roofNames.includes(title.roof)) roofNames.push(title.roof);

  const named = [
    ...["request", "resultBallast", "resultZones"]
      .filter((k) => fileNames[k])
      .map((k) => ({ prefix: jsonPrefix(fileNames[k]), source: `${k} filename` })),
    { prefix: fileNames.pdf ? pdfPrefix(fileNames.pdf, roofNames) : "", source: "pdf filename" },
    { prefix: title.project, source: "PDF title" }
  ].filter((n) => slug(n.prefix));

  const reference = slug(projectName)
    ? { prefix: projectName, source: "request.metaData.project.name" }
    : named.shift() ?? null;
  if (reference && named.length) {
    evaluated.add("PROJ_NAME");
    const ref = slug(reference.prefix);
    const mismatches = new Map();
    for (const n of named) {
      const p = slug(n.prefix);
      // Without a known roof name the PDF prefix may still end with one.
      const loose = n.source === "pdf filename" && !roofNames.length && p.startsWith(ref);
      if (p === ref || loose) continue;
      if (!mismatches.has(p)) mismatches.set(p, { prefix: n.prefix, sources: [] });
      mismatches.get(p).sources.push(n.source);
    }
    for (const m of mismatches.values()) {
      add("PROJ_NAME", "Назва проєкту не збігається з назвою файлів або звіту.", reference.prefix, m.prefix, `${reference.source} ↔ ${m.sources.join(", ")}`);
    }
  }

  // JSON-only rules, per roof
  const dataRoofs = roofs.filter((r) => r.request || r.result);
  for (const roof of roofs) {
    const { request: req, result: res, zones } = roof;

    if (present.request && present.resultBallast && (req || res)) {
      if (!req || !res) {
        add(
          "BALLAST_FIELDS",
          `${tag(roof)}Дах присутній лише в одному з JSON-файлів.`,
          req ? "present" : null,
          res ? "present" : null,
          req ? `${req.path} ↔ resultBallast.roofs` : `request.roofs ↔ ${res.path}`
        );
      } else {
        check(
          "BALLAST_FIELDS",
          req.fields.length === res.fields.length,
          `${tag(roof)}Кількість полів у запиті не збігається з масивом баласту у відповіді.`,
          req.fields.length,
          res.fields.length,
          `${req.path}.fields ↔ ${res.path}.ballast`
        );
        for (const { req: f, res: b } of pairFields(req.fields, res.fields)) {
          if (!b) {
            if (req.fields.length === res.fields.length) {
              add("BALLAST_FIELDS", `${tag(roof)}Для поля немає відповідного запису баласту.`, f.id, null, `${f.path}.identifier ↔ ${res.path}.ballast`);
            }
            continue;
          }
          const a = `${f.shape.rows}×${f.shape.cols}`;
          const c = `${b.shape.rows}×${b.shape.cols}`;
          if (f.shape.rows && b.shape.rows) {
            check("BALLAST_FIELDS", a === c, `${tag(roof)}Розмір матриці баласту не збігається з матрицею панелей.`, a, c, `${f.path}.panels ↔ ${b.path}.ballast`);
          }
        }
      }
    }

    if (present.resultZones && !zones && (req || res)) {
      add("ZONES_POLY", `${tag(roof)}Для даху немає даних про зони.`, "present", null, "resultZones");
    }
    if (zones) {
      for (const key of ZONE_KEYS) {
        const polys = zones.polygons[key];
        const path = `${zones.path}.${key}`;
        check("ZONES_POLY", polys.length > 0, `${tag(roof)}Полігони зони ${key} відсутні.`, "≥ 1", 0, path);
        polys.forEach((p, i) => {
          if (p.validLines < 3) {
            add("ZONES_POLY", `${tag(roof)}Полігон зони ${key} порожній або неповний.`, "≥ 3 lines", p.validLines, `${path}[${i}]`);
          } else if (p.validLines < p.lines) {
            add("ZONES_POLY", `${tag(roof)}Полігон зони ${key} містить некоректні лінії.`, p.lines, p.validLines, `${path}[${i}]`);
          }
        });
      }
    }
  }
  if (present.resultZones && !roofs.length) add("ZONES_POLY", "Файл зон не містить жодного запису.", "≥ 1", 0, "resultZones");

  if (present.resultBallast) {
    evaluated.add("WARNINGS_JSON");
    for (const w of bundle.sharedWarnings) add("WARNINGS_JSON", `Попередження генератора: ${w.text}`, null, w.text, w.path);
    for (const roof of roofs) {
      for (const w of roof.result?.warnings ?? []) {
        add("WARNINGS_JSON", `${tag(roof)}Попередження генератора: ${w.text}`, null, w.text, w.path);
      }
    }
  }

  // PDF rules
  let scope = null;
  let resBallastUnits = bundle.resBallastUnits;
  if (pdf) {
    if (!pdf.hasText) {
      add("PDF_INCOMPLETE", "У PDF не знайдено тексту, перевірки за звітом пропущено.", "text", null, "PDF");
    } else {
      if (known(pdf.roof.terrain) || pdf.terrainEmpty) {
        const target = selectPdfRoof(dataRoofs, pdf, fileNames.pdf);
        check(
          "ROOF_TERRAIN_MISSING",
          !pdf.terrainEmpty,
          "У PDF-звіті порожнє поле Terrain category.",
          target?.request?.terrainCategory || "present",
          null,
          "PDF Overview: Terrain category"
        );
      }

      scope = selectPdfRoof(dataRoofs, pdf, fileNames.pdf);
      if (!scope && dataRoofs.length > 1) {
        add(
          "PDF_INCOMPLETE",
          "Не вдалося визначити, до якого даху належить PDF. Перевірки за звітом пропущено.",
          dataRoofs.map((r) => r.label).join(", "),
          pdf.title || fileNames.pdf || null,
          "PDF title"
        );
      }
    }
  }

  if (scope) {
    const { request: req, result: res } = scope;
    const t = tag(scope);

    // Compares one value; a value the PDF lacks is collected for a single warning.
    const cmp = (code, label, expected, actual, source, same, show = (v) => v) => {
      if (!known(expected)) return;
      if (!known(actual)) {
        missingInPdf.push(label);
        return;
      }
      check(code, same(expected, actual), `${t}${label}: значення в PDF не збігається з JSON.`, show(expected), show(actual), source);
    };
    const cmpNum = (code, label, expected, actual, tolAbs, source, unit = "") =>
      cmp(code, label, expected, actual, source, (a, b) => within(a, b, tolAbs), (v) => (unit ? `${v} ${unit}` : v));
    const cmpMeasure = (code, label, expected, m, tolAbs, source, unit) =>
      cmpNum(code, label, expected, m?.value ?? null, Math.max(tolAbs, m?.slack ?? 0), source, unit);
    const sameEnum = (kind) => (a, b) => {
      const canon = (v) => {
        const w = words(v);
        return config.aliases?.[kind]?.[w.replace(/ /g, "_")] ?? w;
      };
      return canon(a) === canon(b);
    };

    if (req) {
      const r = pdf.roof;
      cmp("ROOF_SPEC", "Country", req.country, r.country, `${req.path}.country ↔ PDF Overview`, sameEnum("country"));
      cmpMeasure("ROOF_SPEC", "Altitude", req.altitudeM, r.altitudeM, tol.dimensionMm / 1000, `${req.path}.altitude ↔ PDF Overview`, "m");
      cmpMeasure("ROOF_SPEC", "Roof height", req.heightMm, r.heightMm, tol.dimensionMm, `${req.path}.height ↔ PDF Overview`, "mm");
      cmpMeasure("ROOF_SPEC", "Parapet height", req.parapetHeightMm, r.parapetHeightMm, tol.dimensionMm, `${req.path}.parapetHeight ↔ PDF Overview`, "mm");
      cmp("ROOF_SPEC", "Roofing material", req.material, r.material, `${req.path}.material ↔ PDF Overview`, sameEnum("material"));

      const el = req.ballastElement;
      if (el) {
        const src = `${req.path}.ballastElement ↔ PDF Number of ballast units`;
        const entry = pdf.ballastEntries[0];
        if (entry) {
          const okWeight = !el.weightKg || !entry.unitKg || within(el.weightKg, entry.unitKg, tol.weightG / 1000);
          const okMaterial = !el.material || words(entry.description).split(" ").includes(el.material);
          check("ROOF_SPEC", okWeight && okMaterial, `${t}Ballast element: значення в PDF не збігається з JSON.`, el.raw, entry.description, src);
        } else if (known(pdf.ballastUnitKg) && el.weightKg) {
          cmpNum("ROOF_SPEC", "Ballast element weight", el.weightKg, pdf.ballastUnitKg, tol.weightG / 1000, src, "kg");
        } else if (res?.weightKg !== 0) {
          missingInPdf.push("Ballast element");
        }
      }

      const p = req.panel;
      const m = pdf.module;
      const d = m.dimensions ?? {};
      cmp("MODULE_SPEC", "Panel model", p.name, m.name, `${p.path}.name ↔ PDF Overview`, (a, b) => slug(a) === slug(b));
      cmpNum("MODULE_SPEC", "Panel length", p.lengthMm, d.lengthMm, tol.dimensionMm, `${p.path}.length ↔ PDF Overview`, "mm");
      cmpNum("MODULE_SPEC", "Panel width", p.widthMm, d.widthMm, tol.dimensionMm, `${p.path}.width ↔ PDF Overview`, "mm");
      cmpNum("MODULE_SPEC", "Panel thickness", p.thicknessMm, d.thicknessMm, tol.dimensionMm, `${p.path}.thickness ↔ PDF Overview`, "mm");
      cmpMeasure("MODULE_SPEC", "Panel weight", p.weightG, m.weightG, tol.weightG, `${p.path}.weight ↔ PDF Overview`, "g");
      cmpNum("MODULE_SPEC", "Panel power", p.powerWp, m.powerWp, 0, `${p.path}.peakPower ↔ PDF Overview`, "Wp");

      cmpNum("PANEL_COUNT", "Panel count", req.panelCount, pdf.panelCount, 0, `${req.path}.fields[].panels ↔ PDF Overview`);
      cmpNum("PANEL_COUNT", "Total power", req.powerKw, pdf.totalPowerKw, Math.max(tol.powerKw, pdf.totalPowerSlack ?? 0), `${req.path} (panels × peakPower) ↔ PDF Overview`, "kWp");
      if (known(p.weightG) && known(pdf.roofLoads.panelWeightKg)) {
        const expected = round((req.panelCount * p.weightG) / 1000);
        cmpNum("PANEL_COUNT", "Total panel weight", expected, pdf.roofLoads.panelWeightKg, Math.max(tol.weightG / 1000, 0.05), `${req.path} (panels × weight) ↔ PDF Roof loads`, "kg");
      }
    }

    const fieldCount = (req ?? res).fields.length;
    const fieldsPath = req ? `${req.path}.fields` : `${res.path}.ballast`;
    const segCount = pdf.segmentCount ?? (pdf.segments.length || null);
    if (known(segCount)) {
      cmpNum("BALLAST_FIELDS", "Segment count", fieldCount, segCount, 0, `${fieldsPath} ↔ PDF Segment count`);
    }

    const unitKg = req?.ballastElement?.weightKg ?? pdf.ballastUnitKg;
    if (res) {
      const units = sumUnits(res.fields, unitKg);
      if (resBallastUnits === null && dataRoofs.length === 1) resBallastUnits = units;
      const zero = res.weightKg === 0;
      if (!(zero && !known(pdf.ballastUnits))) {
        cmpNum("BALLAST_TOTAL", "Number of ballast units", units, pdf.ballastUnits, tol.ballastUnits, `${res.path}.ballast ↔ PDF Number of ballast units`);
      }
      if (!(zero && !known(pdf.totalBallastWeightKg))) {
        cmpNum("BALLAST_TOTAL", "Total ballast weight", res.weightKg, pdf.totalBallastWeightKg, tol.ballastWeightKg, `${res.path}.ballast ↔ PDF Roof loads`, "kg");
      }
    }

    if (pdf.segments.length && pdf.segments.length === fieldCount) {
      const pairs = req ? pairFields(req.fields, res?.fields ?? []) : res.fields.map((b) => ({ req: null, res: b }));
      const fields = pairs.map((x) => ({
        ...x,
        panels: x.req?.panelCount ?? null,
        units: x.res ? resolveUnits(x.res, unitKg) : null,
        weight: x.res?.weightKg ?? null
      }));
      for (const { field: f, segment: s } of pairSegments(fields, pdf.segments)) {
        const seg = `Segment ${s.number}`;
        if (f.req && known(s.panelCount)) {
          cmpNum("PANEL_COUNT", `${seg} panel count`, f.panels, s.panelCount, 0, `${f.req.path}.panels ↔ PDF ${seg}`);
        }
        if (f.res && known(s.ballastUnits)) {
          cmpNum("BALLAST_TOTAL", `${seg} ballast units`, f.units, s.ballastUnits, tol.ballastUnits, `${f.res.path} ↔ PDF ${seg}`);
        }
        if (f.res && known(s.ballastWeightKg)) {
          cmpNum("BALLAST_TOTAL", `${seg} ballast weight`, f.weight, s.ballastWeightKg, tol.ballastWeightKg, `${f.res.path}.ballast ↔ PDF Roof loads for segment ${s.number}`, "kg");
        }
      }
    }

    if (res) {
      // Top-level items describe the whole bundle, so they only apply to a single-roof bundle.
      const items = dataRoofs.length === 1 ? [...res.items, ...bundle.sharedItems] : res.items;
      reconcileBom(items, pdf, t, `${res.path}.items`, add, check, evaluated);
    }

    if (missingInPdf.length) {
      add("PDF_INCOMPLETE", `У PDF не знайдено значень: ${missingInPdf.join(", ")}.`, "present", null, "PDF");
    }
  }

  const hasFail = findings.some((f) => f.status === "FAIL");
  const hasWarn = findings.some((f) => f.status === "WARN");

  const checks = MAIN_RULES.map((code) => {
    const hits = findings.filter((f) => f.code === code);
    const status = hits.some((f) => f.status === "FAIL") ? "FAIL" : hits.length ? hits[0].status : evaluated.has(code) ? "PASS" : "SKIPPED";
    return { code, status, findings: hits.length };
  });

  return {
    verdict: hasFail ? "FAIL" : hasWarn ? "WARN" : "PASS",
    summary: {
      projectName,
      fileNames: { ...fileNames },
      roofCount: dataRoofs.length,
      pdfRoof: scope && multi ? scope.label : null,
      reqPanelCount: present.request ? bundle.reqPanelCount : null,
      pdfPanelCount: pdf?.panelCount ?? null,
      resBallastUnits: present.resultBallast ? resBallastUnits : null,
      pdfBallastUnits: pdf?.ballastUnits ?? null,
      resBallastWeightKg: present.resultBallast ? bundle.resBallastWeightKg : null,
      pdfBallastWeightKg: pdf?.totalBallastWeightKg ?? null,
      pdfPages: pdf?.numPages ?? null,
      visualSkippedPages: pdf?.visualSkippedPages ?? [],
      visualCheck: pdf ? "TEXT_ONLY / VISUAL_SKIPPED" : null
    },
    checks,
    findings
  };
}

function reconcileBom(items, pdf, t, itemsPath, add, check, evaluated) {
  const merged = new Map();
  for (const item of items) {
    const prev = merged.get(item.code);
    if (prev) {
      prev.count += item.count;
      prev.optional = prev.optional && item.optional;
    } else {
      merged.set(item.code, { ...item });
    }
  }

  const src = "PDF Total bill of materials";
  if (!pdf.bomFound) {
    if (!merged.size) return;
    const required = [...merged.values()].filter((i) => !i.optional);
    add(required.length ? "BOM_REQ" : "BOM_OPT", `${t}У PDF не знайдено таблицю Total bill of materials.`, `${merged.size} items`, null, `${itemsPath} ↔ ${src}`);
    return;
  }

  evaluated.add("BOM_REQ");
  evaluated.add("BOM_OPT");
  for (const item of merged.values()) {
    const code = item.optional ? "BOM_OPT" : "BOM_REQ";
    const name = `${item.code}${item.name ? ` (${item.name})` : ""}`;
    const source = `${item.path} ↔ ${src}`;
    const actual = pdf.bomMap.get(item.code);
    if (actual === undefined) {
      const what = item.optional ? "Необов'язковий артикул" : "Обов'язковий артикул";
      add(code, `${t}${what} ${name} відсутній у BOM PDF.`, item.count, null, source);
    } else {
      check(code, actual === item.count, `${t}Кількість артикула ${name} не збігається з BOM PDF.`, item.count, actual, source);
    }
  }

  const reported = new Set();
  for (const row of pdf.bomRows) {
    if (merged.has(row.code) || reported.has(row.code)) continue;
    reported.add(row.code);
    add(
      row.optional ? "BOM_OPT" : "BOM_REQ",
      `${t}Артикул ${row.code}${row.description ? ` (${row.description})` : ""} є в BOM PDF, але відсутній у JSON.`,
      null,
      pdf.bomMap.get(row.code) ?? null,
      `${itemsPath} ↔ ${src} (p. ${row.page})`
    );
  }
}
