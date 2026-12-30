export async function extractPdfSummary(file, pdfjsLib) {
  const buffer = await file.arrayBuffer();
  const doc = await pdfjsLib.getDocument({ data: buffer }).promise;
  const pages = [];

  for (let i = 1; i <= doc.numPages; i += 1) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const text = content.items.map((item) => item.str).join(" ").replace(/\s+/g, " ").trim();
    pages.push({ page: i, text });
  }

  const fullText = pages.map((p) => p.text).join("\n");

  const matchNum = (regex) => {
    const m = fullText.match(regex);
    if (!m) return null;
    return Number(m[1].replace(/,/g, ""));
  };

  const bomMap = new Map();
  const bomRegex = /\b(10\d{5})\b[^\d]{0,120}\b(\d{1,5})\b/g;
  let match;
  while ((match = bomRegex.exec(fullText)) !== null) {
    const code = match[1];
    const amount = Number(match[2]);
    if (!bomMap.has(code)) bomMap.set(code, amount);
  }

  return {
    numPages: doc.numPages,
    totalBallastWeightKg: matchNum(/Total ballast weight\s*([\d,]+\.\d+)\s*kg/i),
    ballastUnits: matchNum(/Number of ballast units[^\d]{0,60}\b(\d{1,6})\b/i),
    panelCount: matchNum(/Panel count\s*\|\s*(\d{1,6})|Panel count\s+(\d{1,6})/i),
    totalPowerKw: matchNum(/Total power\s*([\d,]+\.\d+)\s*kWp/i),
    terrainEmpty: /Terrain category\s+Wind pressure/i.test(fullText),
    bomMap,
    visualSkippedPages: [9, 11, 14, 17, 25, 30].filter((p) => p <= doc.numPages)
  };
}