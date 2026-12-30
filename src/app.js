import { parseJsonBundle } from "./parsers/jsonBundle.js";
import { extractPdfSummary } from "./parsers/pdfReport.js";
import { reconcileBundle } from "./engine/reconcile.js";
import { ROLES, mapFiles } from "./parsers/fileMapper.js";
import { copyText, downloadText, exportFileName, show, summaryRows, toJson, toMarkdown } from "./report/exportMd.js";

const PDFJS_BASE = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.6.82/build";

const ROLE_LABELS = {
  request: "Request JSON",
  resultBallast: "Result Ballast JSON",
  resultZones: "Result Zones JSON",
  pdf: "Report PDF"
};

const SKIP_REASONS = {
  unsupported: () => "підтримуються лише файли .json і .pdf",
  invalidJson: () => "не вдалося прочитати JSON",
  unknown: () => "не вдалося визначити тип файлу",
  duplicate: (label) => `для «${label}» уже вибрано інший файл`,
  conflict: (label) => `кілька файлів підходять для «${label}», додайте лише один`
};

const $ = (id) => document.getElementById(id);
const ui = {
  input: $("fileInput"),
  dropZone: $("dropZone"),
  dropTitle: $("dropTitle"),
  mapping: $("mapping"),
  skipped: $("skipped"),
  runBtn: $("runBtn"),
  clearBtn: $("clearBtn"),
  progress: $("progress"),
  progressText: $("progressText"),
  progressAnnounce: $("progressAnnounce"),
  progressPercent: $("progressPercent"),
  progressBar: $("progressBar"),
  progressFill: $("progressFill"),
  progressSteps: $("progressSteps"),
  progressElapsed: $("progressElapsed"),
  error: $("error"),
  output: $("output")
};
const DROP_TITLE = ui.dropTitle.textContent;
const RUN_LABEL = ui.runBtn.textContent;

let files = {};
let skipped = [];
let busy = false;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Lets the browser paint pending DOM updates before synchronous work starts.
// The timeout covers background tabs, where requestAnimationFrame is paused.
const nextPaint = () =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, 100);
    requestAnimationFrame(() =>
      setTimeout(() => {
        clearTimeout(timer);
        resolve();
      }, 0)
    );
  });

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
}

function render() {
  const hasFiles = ROLES.some((r) => files[r]);

  ui.mapping.replaceChildren(
    ...ROLES.map((role) => {
      const entry = files[role];
      const card = el("div", `card slot ${entry ? "filled" : "empty"}`);
      const head = el("div", "slot-head");
      head.append(el("span", "", ROLE_LABELS[role]));
      card.append(head);

      if (entry) {
        const remove = el("button", "remove", "×");
        remove.type = "button";
        remove.disabled = busy;
        remove.title = "Прибрати файл";
        remove.setAttribute("aria-label", `Прибрати ${ROLE_LABELS[role]}`);
        remove.addEventListener("click", () => {
          delete files[role];
          clearResults();
          render();
        });
        head.append(remove);
        card.append(el("div", "slot-file", entry.file.name), el("div", "muted", formatSize(entry.file.size)));
      } else {
        card.append(el("div", "slot-file", "Файл не додано"));
      }
      return card;
    })
  );

  ui.skipped.hidden = skipped.length === 0;
  ui.skipped.replaceChildren();
  if (skipped.length) {
    const list = el("ul");
    for (const s of skipped) {
      list.append(el("li", "", `${s.file.name}: ${SKIP_REASONS[s.reason](ROLE_LABELS[s.role])}`));
    }
    ui.skipped.append(el("strong", "", "Пропущені файли"), list);
  }

  ui.dropZone.disabled = busy;
  ui.runBtn.disabled = busy || !hasFiles;
  ui.clearBtn.hidden = !hasFiles && skipped.length === 0;
  ui.clearBtn.disabled = busy;
}

function clearResults() {
  ui.output.replaceChildren();
  ui.error.hidden = true;
  ui.error.textContent = "";
}

function showError(message) {
  ui.error.textContent = message;
  ui.error.hidden = false;
}

async function addFiles(list) {
  const batch = Array.from(list ?? []);
  if (busy || !batch.length) return;

  busy = true;
  ui.dropTitle.textContent = "Розпізнаємо файли…";
  render();
  try {
    const result = await mapFiles(batch);
    if (Object.keys(result.mapped).length) {
      files = { ...files, ...result.mapped };
      clearResults();
    }
    skipped = result.skipped;
  } catch (err) {
    showError(`Не вдалося обробити файли: ${err?.message ?? err}`);
  } finally {
    busy = false;
    ui.dropTitle.textContent = DROP_TITLE;
    render();
  }
}

let pdfjsPromise = null;
function loadPdfjs() {
  pdfjsPromise ??= import(`${PDFJS_BASE}/pdf.min.mjs`)
    .then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = `${PDFJS_BASE}/pdf.worker.min.mjs`;
      return lib;
    })
    .catch((err) => {
      pdfjsPromise = null;
      throw new Error(`не вдалося завантажити бібліотеку для читання PDF (${err?.message ?? err})`);
    });
  return pdfjsPromise;
}

function createProgress(steps) {
  const totalWeight = steps.reduce((sum, s) => sum + s.weight, 0);
  const items = steps.map((s) => el("li", "", s.label));
  ui.progressSteps.replaceChildren(...items);

  const startedAt = performance.now();
  const tick = () => {
    ui.progressElapsed.textContent = `Минуло: ${Math.floor((performance.now() - startedAt) / 1000)} с`;
  };
  tick();
  const timer = setInterval(tick, 500);

  let current = -1;
  const setFraction = (fraction) => {
    const done = steps.slice(0, current).reduce((sum, s) => sum + s.weight, 0);
    const percent = Math.round(((done + steps[current].weight * fraction) / totalWeight) * 100);
    ui.progressFill.style.width = `${percent}%`;
    ui.progressPercent.textContent = `${percent}%`;
    ui.progressBar.setAttribute("aria-valuenow", String(percent));
  };

  ui.progress.hidden = false;
  ui.progress.scrollIntoView({ block: "nearest" });

  return {
    async start(id, text) {
      current = steps.findIndex((s) => s.id === id);
      items.forEach((item, i) => {
        item.className = i < current ? "done" : i === current ? "active" : "";
      });
      ui.progressText.textContent = text ?? `${steps[current].label}…`;
      ui.progressAnnounce.textContent = steps[current].label;
      setFraction(0);
      await nextPaint();
    },
    update(fraction, text) {
      ui.progressText.textContent = text;
      setFraction(fraction);
    },
    stop() {
      clearInterval(timer);
      ui.progress.hidden = true;
      ui.progressSteps.replaceChildren();
      ui.progressText.textContent = "";
      ui.progressAnnounce.textContent = "";
    }
  };
}

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

function renderReport(report) {
  const s = report.summary;
  const meta = { generatedAt: new Date().toISOString() };
  const badge = (status) => `<span class="badge ${escapeHtml(status)}">${escapeHtml(status)}</span>`;

  const rows = report.findings
    .map(
      (f) => `<tr>
        <td>${badge(f.status)}</td>
        <td><code>${escapeHtml(f.code)}</code></td>
        <td>${escapeHtml(f.message)}</td>
        <td>${escapeHtml(show(f.expected))}</td>
        <td>${escapeHtml(show(f.actual))}</td>
        <td class="source">${escapeHtml(f.source)}</td>
      </tr>`
    )
    .join("");

  const summary = summaryRows(s)
    .map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`)
    .join("");
  const checks = report.checks
    .map((c) => `<li><code>${escapeHtml(c.code)}</code> ${badge(c.status)}</li>`)
    .join("");
  const visual = s.visualCheck
    ? `<p class="muted"><span class="badge SKIPPED">${escapeHtml(s.visualCheck)}</span> Графічні сторінки (перевірено лише текст, без поклітинної візуальної перевірки): ${s.visualSkippedPages.join(", ") || "немає"}</p>`
    : "";

  ui.output.innerHTML = `
    <div class="result-head">
      <h2>Вердикт: ${badge(report.verdict)}</h2>
      <div class="actions">
        <button class="btn" type="button" data-export="copy">Копіювати Markdown</button>
        <button class="btn" type="button" data-export="md">Завантажити .md</button>
        <button class="btn" type="button" data-export="json">Завантажити .json</button>
      </div>
    </div>
    <div id="exportStatus" class="muted export-status" role="status"></div>
    <dl class="summary">${summary}</dl>
    <div class="table-wrap"><table>
      <thead><tr><th>Рівень</th><th>Код</th><th>Опис</th><th>Очікувалось</th><th>Фактично</th><th>Джерело</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6">Розбіжностей не виявлено.</td></tr>'}</tbody>
    </table></div>
    <h3>Перевірки</h3>
    <ul class="checks">${checks}</ul>
    ${visual}
  `;

  const status = $("exportStatus");
  const actions = {
    copy: async () => {
      await copyText(toMarkdown(report, meta));
      return "Звіт Markdown скопійовано.";
    },
    md: () => downloadText(toMarkdown(report, meta), exportFileName(report, "md"), "text/markdown"),
    json: () => downloadText(toJson(report, meta), exportFileName(report, "json"), "application/json")
  };
  for (const btn of ui.output.querySelectorAll("[data-export]")) {
    btn.addEventListener("click", async () => {
      status.textContent = "";
      try {
        status.textContent = (await actions[btn.dataset.export]()) ?? "";
      } catch (err) {
        status.textContent = `Не вдалося експортувати звіт: ${err?.message ?? err}`;
      }
    });
  }
}

async function runCheck() {
  if (busy) return;
  busy = true;
  clearResults();
  ui.runBtn.textContent = "Перевірка триває…";
  render();

  const pdfFile = files.pdf?.file;
  const steps = [{ id: "json", label: "Обробка JSON", weight: 5 }];
  if (pdfFile) {
    steps.push({ id: "lib", label: "Підготовка до читання PDF", weight: 10 });
    steps.push({ id: "pdf", label: "Читання сторінок PDF", weight: 80 });
  }
  steps.push({ id: "check", label: "Звірка даних", weight: 5 });
  const progress = createProgress(steps);

  try {
    await progress.start("json");
    const bundle = parseJsonBundle({
      request: files.request?.data ?? null,
      resultBallast: files.resultBallast?.data ?? null,
      resultZones: files.resultZones?.data ?? null,
      fileNames: Object.fromEntries(ROLES.map((r) => [r, files[r]?.file.name ?? ""]))
    });

    let pdfSummary = null;
    if (pdfFile) {
      await progress.start("lib", "Завантаження бібліотеки для читання PDF…");
      const pdfjsLib = await loadPdfjs();
      await progress.start("pdf", "Відкриття PDF…");
      pdfSummary = await extractPdfSummary(pdfFile, pdfjsLib, (done, total) => {
        progress.update(done / total, `Читання PDF: сторінка ${Math.min(done + 1, total)} з ${total}`);
      });
    }

    await progress.start("check");
    const report = reconcileBundle(bundle, pdfSummary);
    progress.update(1, "Готово");
    renderReport(report);
  } catch (err) {
    console.error(err);
    showError(`Помилка під час перевірки: ${err?.message ?? err}`);
  } finally {
    progress.stop();
    busy = false;
    ui.runBtn.textContent = RUN_LABEL;
    render();
  }
}

ui.dropZone.addEventListener("click", () => ui.input.click());
ui.input.addEventListener("change", () => {
  addFiles(ui.input.files);
  ui.input.value = "";
});

const isFileDrag = (e) => Array.from(e.dataTransfer?.types ?? []).includes("Files");

ui.dropZone.addEventListener("dragover", (e) => {
  if (!isFileDrag(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = busy ? "none" : "copy";
  if (!busy) ui.dropZone.classList.add("dragging");
});
ui.dropZone.addEventListener("dragleave", () => ui.dropZone.classList.remove("dragging"));
ui.dropZone.addEventListener("drop", (e) => {
  e.preventDefault();
  ui.dropZone.classList.remove("dragging");
  addFiles(e.dataTransfer?.files);
});

// Keep the browser from navigating away when a file is dropped outside the drop zone.
for (const type of ["dragover", "drop"]) {
  window.addEventListener(type, (e) => {
    if (isFileDrag(e)) e.preventDefault();
  });
}

ui.runBtn.addEventListener("click", runCheck);
ui.clearBtn.addEventListener("click", () => {
  files = {};
  skipped = [];
  clearResults();
  render();
});

render();
