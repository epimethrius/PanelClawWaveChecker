/**
 * Parses a number from JSON or PDF text. Returns null when the value is not numeric.
 * Accepts "1,234.5", "2,300", "1.234,5", "0,5" and plain numbers.
 */
export function parseNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;

  let s = value.trim().replace(/[\s\u00a0\u202f]/g, "").replace(/^\u2212/, "-");
  if (!/^[-+]?\d[\d.,]*$/.test(s)) return null;

  if (/^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  else if (/^[-+]?\d{1,3}(\.\d{3})+,\d+$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^[-+]?\d+,\d+$/.test(s)) s = s.replace(",", ".");

  if (!/^[-+]?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Half of the last printed digit, e.g. 0.05 for "8.0". */
export function roundingSlack(text) {
  const m = /[.,](\d+)\s*$/.exec(String(text).trim());
  if (!m) return 0.5;
  if (/,\d{3}$/.test(String(text).trim()) && !String(text).includes(".")) return 0.5;
  return 0.5 * 10 ** -m[1].length;
}

export const round = (n, digits = 3) => {
  if (n === null || n === undefined) return null;
  const f = 10 ** digits;
  return Math.round((n + Number.EPSILON) * f) / f;
};
