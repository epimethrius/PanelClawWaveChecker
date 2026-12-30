export const FILE_LABELS = {
  request: "Request JSON",
  resultBallast: "Result Ballast JSON",
  resultZones: "Result Zones JSON",
  pdf: "Report PDF"
};

export const show = (v) => (v === null || v === undefined || v === "" ? "—" : String(v));

/** Label/value rows shared by the page and the Markdown export. */
export function summaryRows(summary) {
  const kg = (v) => (v === null || v === undefined ? "—" : `${v} kg`);
  const rows = [
    ["Проєкт", show(summary.projectName)],
    ["Кількість дахів", show(summary.roofCount)]
  ];
  if (summary.pdfRoof) rows.push(["Дах у PDF", summary.pdfRoof]);
  rows.push(
    ["Модулів (JSON / PDF)", `${show(summary.reqPanelCount)} / ${show(summary.pdfPanelCount)}`],
    ["Одиниць баласту (JSON / PDF)", `${show(summary.resBallastUnits)} / ${show(summary.pdfBallastUnits)}`],
    ["Вага баласту (JSON / PDF)", `${kg(summary.resBallastWeightKg)} / ${kg(summary.pdfBallastWeightKg)}`]
  );
  return rows;
}

const cell = (v) =>
  show(v)
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/</g, "&lt;")
    .replace(/\r?\n/g, " ");

const table = (head, rows) =>
  [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`)].join("\n");

export function toMarkdown(report, { generatedAt } = {}) {
  const s = report.summary;
  const out = ["# PanelClaw Wave Checker", "", `**Вердикт: ${report.verdict}**`, ""];
  if (generatedAt) out.push(`Створено: ${generatedAt}`, "");

  out.push("## Підсумок", "", table(["Показник", "Значення"], summaryRows(s)), "");
  out.push("## Файли", "", table(["Тип", "Файл"], Object.entries(FILE_LABELS).map(([k, label]) => [label, s.fileNames?.[k]])), "");

  out.push("## Розбіжності", "");
  out.push(
    report.findings.length
      ? table(
          ["Рівень", "Код", "Опис", "Очікувалось", "Фактично", "Джерело"],
          report.findings.map((f) => [f.status, f.code, f.message, f.expected, f.actual, f.source])
        )
      : "Розбіжностей не виявлено.",
    ""
  );

  out.push("## Перевірки", "", table(["Код", "Статус"], report.checks.map((c) => [c.code, c.status])), "");

  if (s.visualCheck) {
    out.push(
      "## Графічні сторінки",
      "",
      `${s.visualCheck}: ${s.visualSkippedPages.join(", ") || "немає"}. Поклітинна візуальна перевірка не виконувалась.`,
      ""
    );
  }
  return out.join("\n");
}

export function toJson(report, { generatedAt } = {}) {
  return `${JSON.stringify(generatedAt ? { generatedAt, ...report } : report, null, 2)}\n`;
}

export function exportFileName(report, ext) {
  const base = String(report.summary.projectName || "bundle")
    .replace(/[^\p{L}\p{N}_-]+/gu, "_")
    .replace(/^_+|_+$/g, "");
  return `${base || "bundle"}_check_${report.verdict}.${ext}`;
}

export async function copyText(text) {
  if (globalThis.navigator?.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to the legacy path when clipboard permission is denied.
    }
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  const ok = document.execCommand("copy");
  area.remove();
  if (!ok) throw new Error("буфер обміну недоступний");
}

export function downloadText(text, fileName, mime = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
