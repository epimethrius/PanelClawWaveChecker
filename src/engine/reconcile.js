import { RULES_CONFIG } from "../rules.js";

export function reconcileBundle(bundle, pdfSummary = null) {
  const findings = [];
  const { roofReq, roofRes, items, warnings, reqPanelCount, resBallastUnits, projectName, fileNames } = bundle;
  const tol = RULES_CONFIG.tolerances;

  const pushFinding = (code, status, message, expected, actual, source) => {
    findings.push({ code, status, message, expected, actual, source });
  };

  if (fileNames.pdf && projectName && !fileNames.pdf.includes(projectName)) {
    pushFinding(
      "PROJ_NAME",
      RULES_CONFIG.severity.PROJ_NAME,
      "Назва проєкту в JSON не збігається з префіксом імені PDF-файлу.",
      projectName,
      fileNames.pdf,
      "metaData.project.name ↔ PDF filename"
    );
  }

  if (roofReq && roofRes) {
    const reqFields = roofReq.fields?.length ?? 0;
    const resFields = roofRes.ballast?.length ?? 0;
    if (reqFields !== resFields) {
      pushFinding(
        "BALLAST_FIELDS",
        RULES_CONFIG.severity.BALLAST_FIELDS,
        "Кількість полів у запиті не збігається з масивом баласту у відповіді.",
        reqFields,
        resFields,
        "roofs[0].fields ↔ roofs[0].ballast"
      );
    }
  }

  if (warnings.length > 0) {
    pushFinding(
      "WARNINGS_JSON",
      RULES_CONFIG.severity.WARNINGS_JSON,
      "У відповіді присутні попередження генератора.",
      0,
      warnings.length,
      "ballastResultBallast.warnings"
    );
  }

  if (pdfSummary) {
    if (pdfSummary.terrainEmpty) {
      pushFinding(
        "ROOF_TERRAIN_MISSING",
        RULES_CONFIG.severity.ROOF_TERRAIN_MISSING,
        "У PDF-звіті порожнє поле Terrain category.",
        roofReq?.terrainCategory ?? "present",
        null,
        "PDF Overview"
      );
    }

    if (pdfSummary.ballastUnits !== null && Math.abs(resBallastUnits - pdfSummary.ballastUnits) > tol.ballastUnits) {
      pushFinding(
        "BALLAST_TOTAL",
        RULES_CONFIG.severity.BALLAST_TOTAL,
        "Не збігається кількість одиниць баласту між JSON та PDF.",
        pdfSummary.ballastUnits,
        resBallastUnits,
        "ballastResultBallast ↔ PDF BOM"
      );
    }

    for (const item of items) {
      const pdfAmount = pdfSummary.bomMap.get(String(item.code));
      const ruleCode = item.optional ? "BOM_OPT" : "BOM_REQ";
      const status = item.optional ? RULES_CONFIG.severity.BOM_OPT : RULES_CONFIG.severity.BOM_REQ;

      if (pdfAmount === undefined) {
        pushFinding(
          ruleCode,
          status,
          `Артикул ${item.code} (${item.name}) відсутній у розпізнаному тексті BOM PDF.`,
          item.count,
          null,
          `items[${item.code}] ↔ PDF BOM`
        );
      } else if (pdfAmount !== item.count) {
        pushFinding(
          ruleCode,
          status,
          `Кількість артикула ${item.code} (${item.name}) не збігається з PDF BOM.`,
          pdfAmount,
          item.count,
          `items[${item.code}] ↔ PDF BOM`
        );
      }
    }
  }

  const hasFail = findings.some((f) => f.status === "FAIL");
  const hasWarn = findings.some((f) => f.status === "WARN");

  return {
    verdict: hasFail ? "FAIL" : hasWarn ? "WARN" : "PASS",
    summary: {
      reqPanelCount,
      resBallastUnits,
      pdfBallastUnits: pdfSummary?.ballastUnits ?? null,
      pdfBallastWeightKg: pdfSummary?.totalBallastWeightKg ?? null,
      visualSkippedPages: pdfSummary?.visualSkippedPages ?? []
    },
    findings
  };
}