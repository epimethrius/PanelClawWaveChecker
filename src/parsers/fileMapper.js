export const ROLES = ["request", "resultBallast", "resultZones", "pdf"];

const ZONE_KEYS = ["edgeZoneLines", "noGoAreaLines", "innerEdgeZoneLines"];

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

function extensionOf(name) {
  const m = /\.([^.]+)$/.exec(name);
  return m ? m[1].toLowerCase() : "";
}

export function detectRoleByName(name) {
  const base = name
    .replace(/\.[^.]+$/, "")
    .replace(/[\s_-]*\(?\d+\)?$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

  // The suffix carries the role; checking it first keeps words in the project prefix from interfering.
  if (/zones?(result)?$/.test(base)) return "resultZones";
  if (/(request|req)$/.test(base)) return "request";
  if (/(resultballast|ballastresult|result)$/.test(base)) return "resultBallast";

  if (/resultzones?|zonesresult/.test(base)) return "resultZones";
  if (/resultballast|ballastresult/.test(base)) return "resultBallast";
  if (/request/.test(base)) return "request";
  return null;
}

export function detectRoleByContent(data) {
  if (Array.isArray(data)) {
    const isZone = (z) => isObject(z) && (ZONE_KEYS.some((k) => has(z, k)) || Object.keys(z).some((k) => /zone/i.test(k)));
    return data.some(isZone) ? "resultZones" : null;
  }
  if (!isObject(data) || !Array.isArray(data.roofs)) return null;

  const roofs = data.roofs.filter(isObject);
  const looksLikeRequest = roofs.some((r) => has(r, "fields"));
  const looksLikeResult = roofs.some((r) => has(r, "ballast") || has(r, "anchors"));
  if (looksLikeRequest !== looksLikeResult) return looksLikeRequest ? "request" : "resultBallast";
  if (looksLikeRequest) return null;

  const weakRequest = isObject(data.metaData);
  const weakResult =
    has(data, "projectId") ||
    Array.isArray(data.items) ||
    Array.isArray(data.warnings) ||
    roofs.some((r) => Array.isArray(r.items) || Array.isArray(r.warnings));
  if (weakRequest !== weakResult) return weakRequest ? "request" : "resultBallast";
  return null;
}

function fitsRole(role, data) {
  if (role === "resultZones") return Array.isArray(data);
  return (role === "request" || role === "resultBallast") && isObject(data);
}

export async function classifyFile(file) {
  const ext = extensionOf(file.name);

  if (ext === "pdf" || (!ext && file.type === "application/pdf")) {
    return { file, role: "pdf", data: null, score: /report/i.test(file.name) ? 2 : 1 };
  }
  if (ext !== "json" && !(!ext && file.type === "application/json")) {
    return { file, role: null, reason: "unsupported" };
  }

  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    return { file, role: null, reason: "invalidJson" };
  }

  const byContent = detectRoleByContent(data);
  const byName = detectRoleByName(file.name);
  const role = byContent ?? (fitsRole(byName, data) ? byName : null);
  if (!role) return { file, role: null, reason: "unknown" };

  return { file, role, data, score: (byContent ? 2 : 0) + (byName === role ? 1 : 0) };
}

/**
 * Maps a batch of files to roles.
 * When several files claim the same role, the strongest match wins;
 * on a tie none of them is assigned and all are reported as conflicts.
 */
export async function mapFiles(files) {
  const classified = [];
  for (const file of files) {
    classified.push(await classifyFile(file));
  }

  const mapped = {};
  const skipped = classified.filter((c) => !c.role).map(({ file, reason }) => ({ file, reason }));

  for (const role of ROLES) {
    const candidates = classified.filter((c) => c.role === role).sort((a, b) => b.score - a.score);
    if (!candidates.length) continue;

    const tie = candidates.length > 1 && candidates[0].score === candidates[1].score;
    if (!tie) mapped[role] = { file: candidates[0].file, data: candidates[0].data };
    for (const c of tie ? candidates : candidates.slice(1)) {
      skipped.push({ file: c.file, role, reason: tie ? "conflict" : "duplicate" });
    }
  }

  return { mapped, skipped };
}
