import { parseNumber, round } from "./numbers.js";

export const ZONE_KEYS = ["edgeZoneLines", "noGoAreaLines", "innerEdgeZoneLines"];

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const asArray = (v) => (Array.isArray(v) ? v : []);
const asText = (v) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const idOf = (v) => (v === null || v === undefined || v === "" ? null : String(v));

/** "CONCRETE_SLAB_4KG" -> { material: "CONCRETE", weightKg: 4 } */
export function parseBallastElement(value) {
  const raw = asText(value);
  if (!raw) return null;
  const m = /(\d+(?:[.,_]\d+)?)\s*_?KG\b/i.exec(raw);
  const weightKg = m ? parseNumber(m[1].replace(/[,_]/, ".")) : null;
  const material = raw.split(/[_\s]+/)[0].toUpperCase();
  return { raw, material: /^[A-Z]+$/.test(material) ? material : null, weightKg: weightKg || null };
}

function readMatrix(value, path, issues) {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value)) {
    issues.push({ path, message: "Очікувався двовимірний масив." });
    return [];
  }
  return value.map((row, i) => {
    if (Array.isArray(row)) return row;
    issues.push({ path: `${path}[${i}]`, message: "Рядок матриці не є масивом." });
    return [];
  });
}

const shapeOf = (matrix) => ({ rows: matrix.length, cols: matrix.reduce((m, r) => Math.max(m, r.length), 0) });

function countInvalid(issues, path, count) {
  if (count) issues.push({ path, message: `Пропущено некоректних числових значень: ${count}.` });
}

function parseField(field, path, issues) {
  const matrix = readMatrix(field?.panels, `${path}.panels`, issues);
  let panelCount = 0;
  let invalid = 0;
  for (const row of matrix) {
    for (const cell of row) {
      if (cell === null) continue;
      const v = typeof cell === "boolean" ? Number(cell) : parseNumber(cell);
      if (v === null) invalid += 1;
      else if (v === 1) panelCount += 1;
    }
  }
  countInvalid(issues, `${path}.panels`, invalid);
  return {
    path,
    id: idOf(field?.identifier),
    orientation: asText(field?.orientation),
    configuration: asText(field?.panelConfiguration),
    panelCount,
    shape: shapeOf(matrix)
  };
}

function parseRequestRoof(roof, index, issues) {
  const path = `request.roofs[${index}]`;
  const num = (obj, key, base = path) => {
    const raw = obj?.[key];
    const v = parseNumber(raw);
    if (v === null && raw !== null && raw !== undefined && raw !== "") {
      issues.push({ path: `${base}.${key}`, message: `Некоректне числове значення: ${JSON.stringify(raw)}.` });
    }
    return v;
  };

  const fields = asArray(roof.fields).map((f, i) => parseField(f, `${path}.fields[${i}]`, issues));
  const panelCount = fields.reduce((s, f) => s + f.panelCount, 0);
  const p = isObject(roof.solarPanel) ? roof.solarPanel : {};
  const pp = `${path}.solarPanel`;
  const panel = {
    path: pp,
    name: asText(p.name),
    lengthMm: num(p, "length", pp),
    widthMm: num(p, "width", pp),
    thicknessMm: num(p, "thickness", pp),
    weightG: num(p, "weight", pp),
    powerWp: num(p, "peakPower", pp)
  };

  return {
    index,
    path,
    id: idOf(roof.identifier),
    name: asText(roof.name),
    country: asText(roof.country),
    altitudeM: num(roof, "altitude"),
    heightMm: num(roof, "height"),
    parapetHeightMm: num(roof, "parapetHeight"),
    material: asText(roof.material),
    terrainCategory: asText(roof.terrainCategory),
    ballastElement: parseBallastElement(roof.ballastElement),
    panel,
    fields,
    panelCount,
    powerKw: panel.powerWp === null ? null : round((panelCount * panel.powerWp) / 1000, 6)
  };
}

function sumDistribution(value, path, issues) {
  if (!Array.isArray(value)) return null;
  let units = 0;
  let grams = 0;
  let seen = false;
  let invalid = 0;
  for (const row of value) {
    for (const cell of asArray(row)) {
      if (!isObject(cell)) continue;
      for (const entry of Object.values(cell)) {
        if (!isObject(entry)) continue;
        const n = parseNumber(entry.numberOfElements);
        const g = parseNumber(entry.ballastWeight);
        if (n === null) {
          invalid += 1;
          continue;
        }
        seen = true;
        units += n;
        grams += g ?? 0;
      }
    }
  }
  countInvalid(issues, path, invalid);
  return seen ? { units, weightKg: grams / 1000 } : null;
}

/**
 * In real exports `ballast[].ballast` holds kilograms per cell and
 * `ballast[].ballastDistribution` holds the number of elements.
 */
function parseBallastField(field, path, issues) {
  const matrix = readMatrix(field?.ballast, `${path}.ballast`, issues);
  let weightKg = 0;
  let invalid = 0;
  for (const row of matrix) {
    for (const cell of row) {
      if (cell === null || cell === undefined) continue;
      const v = parseNumber(cell);
      if (v === null) invalid += 1;
      else weightKg += v;
    }
  }
  countInvalid(issues, `${path}.ballast`, invalid);

  const dist = sumDistribution(field?.ballastDistribution, `${path}.ballastDistribution`, issues);
  if (dist && !matrix.length) weightKg = dist.weightKg;

  return {
    path,
    id: idOf(field?.identifier),
    shape: shapeOf(matrix.length ? matrix : readMatrix(field?.ballastDistribution, path, [])),
    weightKg: round(weightKg),
    units: dist ? dist.units : weightKg === 0 ? 0 : null
  };
}

function parseItems(value, path, issues) {
  const items = [];
  asArray(value).forEach((item, i) => {
    const itemPath = `${path}[${i}]`;
    const code = asText(item?.code);
    const count = parseNumber(item?.count);
    if (!code || count === null) {
      issues.push({ path: itemPath, message: "Пропущено позицію BOM без коректного коду або кількості." });
      return;
    }
    items.push({
      path: itemPath,
      code,
      name: asText(item.name),
      count,
      optional: item.optional === true || item.optional === "true"
    });
  });
  return items;
}

function warningText(w) {
  if (typeof w === "string") return w;
  if (isObject(w)) {
    const text = [w.code ?? w.type ?? w.key, w.message ?? w.description ?? w.text].filter((v) => typeof v === "string" && v);
    if (text.length) return text.join(": ");
  }
  return JSON.stringify(w);
}

const parseWarnings = (value, path) => asArray(value).map((w, i) => ({ path: `${path}[${i}]`, text: warningText(w) }));

function parseResultRoof(roof, index, issues) {
  const path = `resultBallast.roofs[${index}]`;
  const fields = asArray(roof.ballast).map((f, i) => parseBallastField(f, `${path}.ballast[${i}]`, issues));
  return {
    index,
    path,
    id: idOf(roof.identifier),
    ref: idOf(roof.clientReference),
    fields,
    items: parseItems(roof.items, `${path}.items`, issues),
    warnings: parseWarnings(roof.warnings, `${path}.warnings`)
  };
}

/** Fills in unit counts derived from weight when the distribution is absent. */
export function resolveUnits(field, unitKg) {
  if (field.units !== null) return field.units;
  return unitKg ? round(field.weightKg / unitKg, 2) : null;
}

export function sumUnits(fields, unitKg) {
  let total = 0;
  for (const f of fields) {
    const u = resolveUnits(f, unitKg);
    if (u === null) return null;
    total += u;
  }
  return round(total, 2);
}

function isPoint(p) {
  return isObject(p) && parseNumber(p.x) !== null && parseNumber(p.y) !== null;
}

function parseZone(zone, index) {
  const path = `resultZones[${index}]`;
  const polygons = {};
  for (const key of ZONE_KEYS) {
    let list = asArray(zone[key]);
    // Accept a single flat polygon as well as the usual list of polygons.
    if (list.length && isObject(list[0])) list = [list];
    polygons[key] = list.map((poly) => {
      const lines = asArray(poly);
      const valid = lines.filter((l) => isObject(l) && isPoint(l.start) && isPoint(l.end)).length;
      return { lines: lines.length, validLines: valid };
    });
  }
  return { index, path, ref: idOf(zone.clientReference) ?? idOf(zone.roofId), polygons };
}

/** Pairs entries by reference id first, then by position among the leftovers. */
function pairByRef(keys, candidates) {
  const used = new Set();
  const pairs = keys.map((key) => {
    const hit = key === null ? undefined : candidates.find((c) => !used.has(c) && c.ref === key);
    if (hit) used.add(hit);
    return hit ?? null;
  });
  return pairs.map((hit, i) => {
    if (hit) return hit;
    const fallback = candidates.find((c) => !used.has(c) && (c.ref === null || keys[i] === null) && c.index === i);
    if (fallback) used.add(fallback);
    return fallback ?? null;
  });
}

function readRoofs(doc, name, issues) {
  if (doc === null) return [];
  if (!isObject(doc) || !Array.isArray(doc.roofs)) {
    issues.push({ path: `${name}.roofs`, message: "Масив roofs відсутній." });
    return [];
  }
  if (!doc.roofs.length) issues.push({ path: `${name}.roofs`, message: "Масив roofs порожній." });
  return doc.roofs.map((r, i) => {
    if (isObject(r)) return r;
    issues.push({ path: `${name}.roofs[${i}]`, message: "Запис даху не є об'єктом." });
    return {};
  });
}

export function parseJsonBundle({ request = null, resultBallast = null, resultZones = null, fileNames = {} } = {}) {
  const issues = [];
  const present = {
    request: request !== null && request !== undefined,
    resultBallast: resultBallast !== null && resultBallast !== undefined,
    resultZones: resultZones !== null && resultZones !== undefined
  };

  const reqRoofs = readRoofs(present.request ? request : null, "request", issues).map((r, i) => parseRequestRoof(r, i, issues));
  const resRoofs = readRoofs(present.resultBallast ? resultBallast : null, "resultBallast", issues).map((r, i) =>
    parseResultRoof(r, i, issues)
  );

  if (present.resultZones && !Array.isArray(resultZones)) {
    issues.push({ path: "resultZones", message: "Очікувався масив зон." });
  }
  const zones = asArray(resultZones).map((z, i) => parseZone(isObject(z) ? z : {}, i));

  // A single roof on each side always belongs together.
  const paired =
    reqRoofs.length === 1 && resRoofs.length === 1 ? [resRoofs[0]] : pairByRef(reqRoofs.map((r) => r.id), resRoofs);
  const roofs = reqRoofs.map((req, i) => ({ key: req.id, request: req, result: paired[i], zones: null }));
  for (const res of resRoofs) {
    if (!paired.includes(res)) roofs.push({ key: res.ref, request: null, result: res, zones: null });
  }

  const pairedZones = roofs.length === 1 && zones.length === 1 ? [zones[0]] : pairByRef(roofs.map((r) => r.key), zones);
  roofs.forEach((roof, i) => {
    roof.zones = pairedZones[i];
  });
  for (const z of zones) {
    if (!pairedZones.includes(z)) roofs.push({ key: z.ref, request: null, result: null, zones: z });
  }

  for (const roof of roofs) {
    roof.label = roof.request?.name || (roof.key !== null ? `#${roof.key}` : `#${roofs.indexOf(roof)}`);
    if (!roof.result) continue;
    const unitKg = roof.request?.ballastElement?.weightKg ?? null;
    roof.result.weightKg = round(roof.result.fields.reduce((s, f) => s + f.weightKg, 0));
    roof.result.units = sumUnits(roof.result.fields, unitKg);
  }

  const sharedItems = present.resultBallast ? parseItems(resultBallast?.items, "resultBallast.items", issues) : [];
  const sharedWarnings = present.resultBallast ? parseWarnings(resultBallast?.warnings, "resultBallast.warnings") : [];

  const units = resRoofs.map((r) => r.units);
  return {
    projectName: asText(request?.metaData?.project?.name),
    fileNames: { request: "", resultBallast: "", resultZones: "", pdf: "", ...fileNames },
    present,
    roofs,
    sharedItems,
    sharedWarnings,
    items: [...sharedItems, ...resRoofs.flatMap((r) => r.items)],
    warnings: [...sharedWarnings, ...resRoofs.flatMap((r) => r.warnings)],
    reqPanelCount: reqRoofs.reduce((s, r) => s + r.panelCount, 0),
    resBallastUnits: units.some((u) => u === null) ? null : round(units.reduce((s, u) => s + u, 0), 2),
    resBallastWeightKg: round(resRoofs.reduce((s, r) => s + r.weightKg, 0)),
    issues
  };
}
