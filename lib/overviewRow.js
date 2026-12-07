// 1.1 안건 개요는 안건마다 module_rows(0번)에 category "overview" 행 하나로 저장한다.
// 그런데 저장이 겹치면 행이 두 개 이상 생긴 안건이 있었다(2026-12-07, 2026-05-사상). 그러면 화면은
// maybeSingle() 오류로 빈 칸을 보여주고, 다시 쓰면 행이 또 생기고, 보고서는 아무 행이나 골랐다.
// → 읽는 곳은 모두 이 함수로 합쳐서 쓴다: 오래된 행부터 차례로 덮되, 빈 값은 덮지 않는다.
//    (나중 행에서 빈 칸이 된 게 일부러 지운 건지 못 불러와 빈 건지 알 수 없어서, 적힌 내용을 살린다)
// 화면(Module0Overview)은 합친 내용을 가장 최근 행에 저장하고 나머지 행은 RETIRED_CATEGORY로 바꿔 둔다.
export const OVERVIEW_CATEGORY = "overview";
export const RETIRED_OVERVIEW_CATEGORY = "overview_merged";

function isEmpty(v) {
  return v === null || v === undefined || (typeof v === "string" && v.trim() === "");
}

// rows: row_data 목록(오래된 것 → 최근 것 순서). overview가 아닌 행은 건너뛴다.
export function mergeOverviewData(rowDataList) {
  const merged = {};
  for (const d of rowDataList || []) {
    if (d?.category !== OVERVIEW_CATEGORY) continue;
    for (const [k, v] of Object.entries(d)) {
      if (!isEmpty(v) || !(k in merged)) merged[k] = v;
    }
  }
  return merged;
}
