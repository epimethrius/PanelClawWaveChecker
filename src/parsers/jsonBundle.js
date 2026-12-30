export function parseJsonBundle({ request, resultBallast, resultZones, fileNames = {} }) {
  const roofReq = request?.roofs?.[0] ?? null;
  const roofRes = resultBallast?.roofs?.[0] ?? null;

  const reqPanelCount = (roofReq?.fields ?? []).reduce((sum, field) => {
    const rows = field?.panels ?? [];
    return sum + rows.reduce((rSum, row) => rSum + row.filter((v) => v === 1).length, 0);
  }, 0);

  const resBallastUnits = (roofRes?.ballast ?? []).reduce((sum, fieldBallast) => {
    const matrix = fieldBallast?.ballast ?? [];
    return (
      sum +
      matrix.reduce(
        (mSum, row) =>
          mSum +
          row.reduce((cSum, cell) => (typeof cell === "number" && Number.isFinite(cell) ? cSum + cell : cSum), 0),
        0
      )
    );
  }, 0);

  return {
    projectName: request?.metaData?.project?.name ?? "",
    fileNames,
    roofReq,
    roofRes,
    zones: Array.isArray(resultZones) ? resultZones : [],
    warnings: resultBallast?.warnings ?? [],
    items: resultBallast?.items ?? [],
    reqPanelCount,
    resBallastUnits
  };
}