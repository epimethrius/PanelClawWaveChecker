export const RULES_CONFIG = {
  tolerances: {
    powerKw: 0.01,
    ballastUnits: 1,
    ballastWeightKg: 4.0,
    dimensionMm: 1,
    weightG: 100
  },
  severity: {
    PROJ_NAME: "WARN",
    ROOF_SPEC: "FAIL",
    ROOF_TERRAIN_MISSING: "WARN",
    MODULE_SPEC: "FAIL",
    PANEL_COUNT: "FAIL",
    BALLAST_TOTAL: "FAIL",
    BALLAST_FIELDS: "FAIL",
    BOM_REQ: "FAIL",
    BOM_OPT: "WARN",
    ZONES_POLY: "WARN",
    WARNINGS_JSON: "WARN",
    // Supporting rules for incomplete input.
    JSON_INVALID: "WARN",
    PDF_INCOMPLETE: "WARN"
  },
  // Alternative spellings used by the PDF report for enum values in the request.
  aliases: {
    country: {
      UK: "UNITED KINGDOM",
      GB: "UNITED KINGDOM",
      GREAT_BRITAIN: "UNITED KINGDOM",
      US: "UNITED STATES",
      USA: "UNITED STATES",
      THE_NETHERLANDS: "NETHERLANDS",
      CZECHIA: "CZECH REPUBLIC"
    },
    material: {}
  }
};
