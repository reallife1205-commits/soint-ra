// 안건마다 하나만 있어야 하는 행(1.1 개요 "overview", 3장 판단 양식 "ownership_lease"·"agreement" 등)이
// 저장이 겹쳐 두 개 이상 생긴 안건이 있었다(2026-12-07 확인: 2026-05·13 개요, 2026-12·15 3.1·3.5).
// 그러면 화면은 maybeSingle() 오류로 빈 칸을 보여주고, 다시 쓰면 행이 또 생기고, 보고서는 아무 행이나 골랐다.
// → 읽는 곳은 모두 이 함수로 합쳐서 쓴다: 오래된 행부터 차례로 덮되, 빈 값은 덮지 않는다.
//    (나중 행에서 빈 칸이 된 게 일부러 지운 건지 못 불러와 빈 건지 알 수 없어서, 적힌 내용을 살린다)
// 화면은 합친 내용을 가장 최근 행에 저장하고 나머지 행은 category를 retiredCategory(...)로 바꿔 둔다(삭제 안 함).
export const OVERVIEW_CATEGORY = "overview";

export function retiredCategory(category) {
  return `${category}_merged`;
}
export const RETIRED_OVERVIEW_CATEGORY = retiredCategory(OVERVIEW_CATEGORY);

function isEmpty(v) {
  if (v === null || v === undefined) return true;
  if (typeof v === "string") return v.trim() === "";
  if (typeof v === "object") return Object.values(v).every((x) => !x); // 체크 목록 {key: false}
  return false;
}

// rowDataList: row_data 목록(오래된 것 → 최근 것 순서). 다른 category 행은 건너뛴다. 없으면 null.
export function mergeSingleRowData(rowDataList, category) {
  let merged = null;
  for (const d of rowDataList || []) {
    if (d?.category !== category) continue;
    merged = merged || {};
    for (const [k, v] of Object.entries(d)) {
      if (!isEmpty(v) || !(k in merged)) merged[k] = v;
    }
  }
  return merged;
}

export function mergeOverviewData(rowDataList) {
  return mergeSingleRowData(rowDataList, OVERVIEW_CATEGORY) || {};
}

// 화면에서 쓰는 불러오기: 행을 모두 읽어 합치고, 여러 개였으면 최근 행에 합친 내용을 저장·나머지는 은퇴.
// 반환: { rowId, data(합친 row_data 또는 null), error }
export async function loadSingleRow(supabase, { caseId, moduleNumber, category }) {
  const { data, error } = await supabase
    .from("module_rows")
    .select("id, row_data, updated_at")
    .eq("case_id", caseId)
    .eq("module_number", moduleNumber)
    .contains("row_data", { category })
    .order("updated_at", { ascending: true, nullsFirst: true });
  if (error) return { rowId: null, data: null, error };
  const rows = data || [];
  if (!rows.length) return { rowId: null, data: null, error: null };
  const merged = mergeSingleRowData(rows.map((r) => r.row_data), category);
  const keep = rows[rows.length - 1];
  if (rows.length > 1) {
    const { error: mergeError } = await supabase
      .from("module_rows")
      .update({ row_data: merged, updated_at: new Date().toISOString() })
      .eq("id", keep.id);
    if (!mergeError) {
      for (const r of rows.slice(0, -1)) {
        await supabase
          .from("module_rows")
          .update({ row_data: { ...r.row_data, category: retiredCategory(category) } })
          .eq("id", r.id);
      }
    }
  }
  return { rowId: keep.id, data: merged, error: null };
}

// 새 행을 만들기 전에 다른 탭 등에서 이미 만든 행이 있는지 확인(가장 최근 행 id, 없으면 null)
export async function findLatestRowId(supabase, { caseId, moduleNumber, category }) {
  const { data } = await supabase
    .from("module_rows")
    .select("id")
    .eq("case_id", caseId)
    .eq("module_number", moduleNumber)
    .contains("row_data", { category })
    .order("updated_at", { ascending: false, nullsFirst: false })
    .limit(1);
  return data?.[0]?.id || null;
}
