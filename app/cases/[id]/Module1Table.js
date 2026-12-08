"use client";

import { useEffect, useState } from "react";
import { useModuleRows } from "@/lib/useModuleRows";
import { SUBSTANCE_LABELS, findSubstanceKey } from "@/lib/substances";
import { CONCERN_STANDARDS, ACTION_STANDARDS, parseRegionGrade } from "@/lib/soilStandards";

const FIELDS = [
  { key: "contaminant", label: "오염물질", width: 115 },
  { key: "depth", label: "심도", width: 80 },
  { key: "depth_start", label: "시작 깊이", width: 72, group: "깊이(m)" },
  { key: "depth_end", label: "끝 깊이", width: 72, group: "깊이(m)" },
  // "초과내역(시료수)" 그룹 헤더에 이미 "초과"가 있어서, 하위 칸에서 또 "초과"까지 쓰면
  // 100px 칸에 글자가 빡빡해 보였다(캡처뿐 아니라 화면에서도 마찬가지라는 사용자 확인) —
  // 그룹 헤더가 문맥을 주니 하위 칸은 "우려기준"/"대책기준"만으로 줄임.
  { key: "concern_standard", label: "우려기준", width: 108, group: "초과내역(시료수)" },
  { key: "action_standard", label: "대책기준", width: 108, group: "초과내역(시료수)" },
  { key: "max_concentration", label: "최고농도", unit: "(mg/kg)", width: 117 },
  { key: "area", label: "오염면적", unit: "(m²)", footnote: "1)", width: 110 },
  { key: "volume", label: "오염량", unit: "(m³)", footnote: "2)", width: 100 },
];

// FIELDS를 그룹 단위로 묶어 2단 헤더를 구성하기 위한 헬퍼
const HEADER_GROUPS = [];
FIELDS.forEach((f) => {
  const last = HEADER_GROUPS[HEADER_GROUPS.length - 1];
  if (f.group && last && last.group === f.group) {
    last.fields.push(f);
  } else {
    HEADER_GROUPS.push({ group: f.group || null, fields: [f] });
  }
});

const CELL_BORDER = "1px solid var(--color-border)";

function toNum(v) {
  // 천 단위 쉼표(예: "1,250")가 있으면 parseFloat가 1로 읽어버려서 먼저 제거한다.
  const n = parseFloat(String(v ?? "").replace(/,/g, ""));
  return isNaN(n) ? 0 : n;
}

// 천 단위 쉼표를 자동으로 넣는 칸(최고농도·오염면적·오염량·물질별 면적 합계).
const COMMA_KEYS = ["max_concentration", "area", "volume", "area_total"];

// "9836" → "9,836", "12345.67" → "12,345.67". 소수점 아래는 쓴 그대로 두고(반올림 안 함),
// 숫자가 아닌 값("-", "불검출" 등)은 손대지 않는다.
function addThousandsCommas(v) {
  const raw = String(v ?? "").trim().replace(/,/g, "");
  const m = raw.match(/^(-?)(\d+)(\.\d*)?$/);
  if (!m) return v;
  return m[1] + m[2].replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (m[3] || "");
}

function formatSum(n) {
  return Number(Math.round(n * 100) / 100).toLocaleString("ko-KR", {
    maximumFractionDigits: 2,
  });
}

// 최고농도가 법정 우려기준/대책기준을 초과하는지 판단 ("action" > "concern" > null 순)
function exceedLevel(contaminant, maxConcentration, zone) {
  const val = parseFloat(String(maxConcentration ?? "").replace(/,/g, ""));
  if (!zone || isNaN(val) || val <= 0) return null;
  const key = findSubstanceKey(contaminant);
  if (!key) return null;
  const action = ACTION_STANDARDS[key]?.[zone];
  const concern = CONCERN_STANDARDS[key]?.[zone];
  if (action !== undefined && val > action) return "action";
  if (concern !== undefined && val > concern) return "concern";
  return null;
}

function summarizeGroup(items) {
  let concern = 0;
  let action = 0;
  let area = 0;
  let volume = 0;
  let maxConc = null;
  let minStart = null;
  let maxEnd = null;
  items.forEach(({ data }) => {
    concern += toNum(data.concern_standard);
    action += toNum(data.action_standard);
    area += toNum(data.area);
    volume += toNum(data.volume);
    if (data.max_concentration !== undefined && data.max_concentration !== "") {
      const c = toNum(data.max_concentration);
      if (maxConc === null || c > maxConc) maxConc = c;
    }
    if (data.depth_start !== undefined && data.depth_start !== "") {
      const s = toNum(data.depth_start);
      if (minStart === null || s < minStart) minStart = s;
    }
    if (data.depth_end !== undefined && data.depth_end !== "") {
      const e = toNum(data.depth_end);
      if (maxEnd === null || e > maxEnd) maxEnd = e;
    }
  });
  return { concern, action, area, volume, maxConc, minStart, maxEnd };
}

// 합계 행의 깊이 범위: 담당자가 직접 쓴 값이 있으면 그 값, 없으면 시작·끝 깊이로 자동계산한 값.
function autoDepthRange(s) {
  return s.minStart !== null && s.maxEnd !== null ? `${s.minStart}-${s.maxEnd}` : "";
}

// 합계 행 깊이 칸 — 비워두면 자동계산 값이 흐리게 보이고, 쓰면 그 값이 우선한다.
// 흐린 자동계산 값은 placeholder라 커서를 넣어 고칠 수가 없어서 "입력이 안 된다"로 보였다 —
// 칸을 누르면 자동계산 값을 실제 글자로 채워서 바로 고칠 수 있게 하고, 안 고치고 벗어나면
// 다시 비워서(자동계산 유지) 저장되지 않게 한다.
function DepthRangeInput({ value, auto, onChange, onBlur, bold }) {
  return (
    <input
      value={value || ""}
      onChange={(e) => onChange(e.target.value)}
      onFocus={(e) => {
        if (!value && auto) onChange(auto);
      }}
      onBlur={(e) => {
        const v = e.target.value.trim();
        onBlur(v === auto ? "" : v);
      }}
      placeholder={auto || "직접 입력"}
      title="비워두면 시작·끝 깊이로 자동계산돼요. 직접 쓰면 그 값이 표와 보고서에 들어가요."
      style={{
        width: "100%",
        border: "none",
        textAlign: "center",
        background: "var(--color-badge-blue-bg)",
        padding: "6px 4px",
        borderRadius: 4,
        fontSize: 15,
        fontWeight: bold ? 700 : 600,
      }}
    />
  );
}

export default function Module1Table({ caseId, caseInfo }) {
  const { rows, loading, addRow, updateRow, deleteRow } = useModuleRows(caseId, 1);
  const zone = parseRegionGrade(caseInfo?.region_grade);

  // 타이핑 중에는 화면에만 반영하고, 창고 저장은 나중에(포커스 벗어날 때) 하기 위한 임시 상태
  const [localValues, setLocalValues] = useState({});

  useEffect(() => {
    const next = {};
    rows.forEach((row) => {
      // 쉼표 기능 전에 저장된 숫자("9836")도 화면에는 쉼표를 넣어 보여준다.
      const d = { ...row.row_data };
      COMMA_KEYS.forEach((k) => {
        if (d[k]) d[k] = addThousandsCommas(d[k]);
      });
      next[row.id] = d;
    });
    setLocalValues(next);
  }, [rows]);

  function handleLocalChange(rowId, key, value) {
    setLocalValues((prev) => ({
      ...prev,
      [rowId]: { ...prev[rowId], [key]: value },
    }));
  }

  // override: 칸이 저장할 값을 직접 넘길 때(깊이 합계 칸). ""이면 그 항목을 지워 자동계산으로 돌린다.
  function handleBlurSave(row, key, override) {
    let newData = localValues[row.id] || row.row_data;
    if (override !== undefined) {
      newData = { ...newData };
      if (override === "") delete newData[key];
      else newData[key] = override;
      const saved = newData;
      setLocalValues((prev) => ({ ...prev, [row.id]: saved }));
    }
    // 숫자 칸은 칸을 벗어날 때 천 단위 쉼표를 넣어서 화면·저장값 모두 "9,836" 형태로 맞춘다.
    if (COMMA_KEYS.includes(key) && newData[key]) {
      const formatted = addThousandsCommas(newData[key]);
      if (formatted !== newData[key]) {
        newData = { ...newData, [key]: formatted };
        setLocalValues((prev) => ({ ...prev, [row.id]: newData }));
      }
    }
    if (JSON.stringify(newData) !== JSON.stringify(row.row_data)) {
      updateRow(row.id, newData);
    }
  }

  const groups = [];
  const groupIndex = {};
  rows.forEach((row) => {
    const d = localValues[row.id] || row.row_data;
    const name = d.contaminant || "";
    if (!(name in groupIndex)) {
      groupIndex[name] = groups.length;
      groups.push({ name, items: [] });
    }
    groups[groupIndex[name]].items.push({ row, data: d });
  });

  const grandTotal = summarizeGroup(
    rows.map((row) => ({ data: localValues[row.id] || row.row_data }))
  );
  // 오염면적은 심도별 중첩이 있어 단순 합산이 아니라 물질별로 직접 입력받고,
  // 전체 합계는 그 입력값들을 더한 값으로 계산한다(오염량은 기존대로 단순 합산 유지).
  const grandAreaTotal = groups.reduce(
    (sum, g) => sum + toNum(g.items[0]?.data?.area_total),
    0
  );

  const depthGroups = [];
  const depthGroupIndex = {};
  rows.forEach((row) => {
    const d = localValues[row.id] || row.row_data;
    const label = d.depth || "";
    if (!(label in depthGroupIndex)) {
      depthGroupIndex[label] = depthGroups.length;
      depthGroups.push({ label, items: [] });
    }
    depthGroups[depthGroupIndex[label]].items.push({ row, data: d });
  });

  return (
    <div>
      <datalist id="substance-options">
        {SUBSTANCE_LABELS.map((label) => (
          <option key={label} value={label} />
        ))}
      </datalist>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", tableLayout: "fixed", borderCollapse: "collapse", fontSize: 15 }}>
          <thead>
            {/* 2단 헤더(rowSpan=2 셀 + 그룹 헤더 2행)는 화면에서는 브라우저가 자동으로 두
                행의 높이를 알맞게 나눠주지만, 오염현황 테이블 캡처(html2canvas)에서는 이
                자동 분배가 브라우저와 다르게 계산돼 아래쪽(2번째) 헤더 줄이 눌리거나 잘려
                찍히는 문제가 있었다 — 두 행 모두 명시적인 height를 줘서 분배를 브라우저의
                추측에 맡기지 않고 고정한다. */}
            <tr style={{ background: "#f6f8f4", height: 34 }}>
              {HEADER_GROUPS.map((g) =>
                g.group ? (
                  <th
                    key={g.group}
                    colSpan={g.fields.length}
                    style={{
                      textAlign: "center",
                      padding: "8px 8px",
                      border: CELL_BORDER,
                      fontWeight: 600,
                      color: "var(--color-text-muted)",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {g.group}
                  </th>
                ) : (
                  <th
                    key={g.fields[0].key}
                    rowSpan={2}
                    style={{
                      width: g.fields[0].width,
                      textAlign: "center",
                      // 위쪽 여백을 아래쪽보다 넉넉하게 둔다 — 캡처(html2canvas) 결과에서
                      // 표 맨 위쪽 글자가 아주 살짝 잘려 보이는 현상이 반복적으로 있었는데,
                      // 위쪽에 여유를 더 주면 잘려도 빈 여백만 깎여서 글자엔 영향이 없다.
                      padding: g.fields[0].unit ? "8px 8px 4px" : "10px 8px 6px",
                      border: CELL_BORDER,
                      fontWeight: 600,
                      color: "var(--color-text-muted)",
                      whiteSpace: "nowrap",
                      verticalAlign: "middle",
                    }}
                  >
                    {g.fields[0].unit ? (
                      <>
                        <div style={{ lineHeight: "20px" }}>
                          {g.fields[0].label}
                          {g.fields[0].footnote && <sup>{g.fields[0].footnote}</sup>}
                        </div>
                        <div style={{ fontWeight: 400, lineHeight: "20px" }}>{g.fields[0].unit}</div>
                      </>
                    ) : (
                      g.fields[0].label
                    )}
                  </th>
                )
              )}
              <th
                rowSpan={2}
                style={{ width: 40, border: CELL_BORDER, textAlign: "center" }}
                title="삭제"
              >
                🗑️
              </th>
            </tr>
            <tr style={{ background: "#f6f8f4", height: 34 }}>
              {HEADER_GROUPS.filter((g) => g.group).flatMap((g) =>
                g.fields.map((f) => (
                  <th
                    key={f.key}
                    style={{
                      width: f.width,
                      textAlign: "center",
                      padding: "8px 8px",
                      border: CELL_BORDER,
                      fontWeight: 600,
                      color: "var(--color-text-muted)",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {f.label}
                  </th>
                ))
              )}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={FIELDS.length + 1} style={{ padding: 20, textAlign: "center", color: "var(--color-text-muted)", border: CELL_BORDER }}>
                  불러오는 중...
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={FIELDS.length + 1} style={{ padding: 20, textAlign: "center", color: "var(--color-text-muted)", border: CELL_BORDER }}>
                  오염물질을 추가하세요
                </td>
              </tr>
            ) : (
              <>
                {groups.flatMap((group) => {
                  const itemRows = group.items.map(({ row }, index) => {
                    const localRow = localValues[row.id] || row.row_data;
                    const isConcernExceed = localRow.concern_standard;
                    const isActionExceed = localRow.action_standard;
                    const concExceed = exceedLevel(localRow.contaminant, localRow.max_concentration, zone);
                    const fields = FIELDS.filter((f) => f.key !== "contaminant");
                    return (
                      <tr key={row.id}>
                        {index === 0 && (
                          <td
                            rowSpan={group.items.length + 1}
                            style={{ padding: "4px 6px", verticalAlign: "middle", border: CELL_BORDER }}
                          >
                            <input
                              value={localRow.contaminant || ""}
                              onChange={(e) => handleLocalChange(row.id, "contaminant", e.target.value)}
                              onBlur={() => handleBlurSave(row, "contaminant")}
                              list="substance-options"
                              style={{
                                width: "100%",
                                border: "none",
                                textAlign: "center",
                                background: "transparent",
                                padding: "6px 4px",
                                borderRadius: 4,
                                fontSize: 15,
                                fontWeight: 600,
                              }}
                            />
                            <button
                              onClick={() => addRow({ contaminant: group.name })}
                              title="이 오염물질에 심도 행 추가"
                              style={{
                                display: "block",
                                width: "100%",
                                marginTop: 4,
                                border: "none",
                                background: "transparent",
                                color: "var(--color-primary)",
                                cursor: "pointer",
                                fontSize: 13,
                              }}
                            >
                              + 심도 추가
                            </button>
                          </td>
                        )}
                        {fields.map((f) => (
                          <td key={f.key} style={{ padding: "4px 6px", border: CELL_BORDER }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                              {f.key === "depth_end" && (
                                <span style={{ color: "var(--color-text-muted)" }}>~</span>
                              )}
                              <input
                                value={localRow[f.key] || ""}
                                onChange={(e) => handleLocalChange(row.id, f.key, e.target.value)}
                                onBlur={() => handleBlurSave(row, f.key)}
                                style={{
                                  width: "100%",
                                  border: "none",
                                  textAlign: "center",
                                  background:
                                    f.key === "concern_standard" && isConcernExceed
                                      ? "var(--color-badge-yellow-bg)"
                                      : f.key === "action_standard" && isActionExceed
                                      ? "var(--color-badge-red-bg)"
                                      : f.key === "max_concentration" && concExceed === "action"
                                      ? "var(--color-badge-red-bg)"
                                      : f.key === "max_concentration" && concExceed === "concern"
                                      ? "var(--color-badge-yellow-bg)"
                                      : "transparent",
                                  padding: "6px 4px",
                                  borderRadius: 4,
                                  fontSize: 15,
                                }}
                              />
                            </div>
                          </td>
                        ))}
                        <td style={{ border: CELL_BORDER, textAlign: "center" }}>
                          <button
                            onClick={() => deleteRow(row.id)}
                            style={{
                              border: "none",
                              background: "transparent",
                              color: "var(--color-text-muted)",
                              cursor: "pointer",
                            }}
                            title="삭제"
                          >
                            ✕
                          </button>
                        </td>
                      </tr>
                    );
                  });

                  const s = summarizeGroup(group.items);
                  const firstRow = group.items[0].row;
                  const firstRowData = localValues[firstRow.id] || firstRow.row_data;
                  const subtotalRow = (
                    <tr key={`${group.name}-subtotal`} style={{ fontWeight: 600 }}>
                      <td style={{ padding: "6px 6px", textAlign: "center", border: CELL_BORDER }}>
                        합계
                      </td>
                      <td colSpan={2} style={{ padding: "2px 6px", border: CELL_BORDER }}>
                        <DepthRangeInput
                          value={firstRowData.depth_range_total}
                          auto={autoDepthRange(s)}
                          onChange={(v) => handleLocalChange(firstRow.id, "depth_range_total", v)}
                          onBlur={(v) => handleBlurSave(firstRow, "depth_range_total", v)}
                        />
                      </td>
                      <td style={{ padding: "6px 6px", textAlign: "center", border: CELL_BORDER }}>
                        {formatSum(s.concern)}
                      </td>
                      <td style={{ padding: "6px 6px", textAlign: "center", border: CELL_BORDER }}>
                        {formatSum(s.action)}
                      </td>
                      <td style={{ padding: "6px 6px", textAlign: "center", border: CELL_BORDER }}>
                        {s.maxConc !== null ? formatSum(s.maxConc) : "-"}
                      </td>
                      <td style={{ padding: "2px 6px", border: CELL_BORDER }}>
                        <input
                          value={firstRowData.area_total || ""}
                          onChange={(e) => handleLocalChange(firstRow.id, "area_total", e.target.value)}
                          onBlur={() => handleBlurSave(firstRow, "area_total")}
                          placeholder="직접 입력"
                          title="심도별 중첩을 감안한 실제 오염면적을 직접 입력"
                          style={{
                            width: "100%",
                            border: "none",
                            textAlign: "center",
                            background: "var(--color-badge-blue-bg)",
                            padding: "6px 4px",
                            borderRadius: 4,
                            fontSize: 15,
                            fontWeight: 600,
                          }}
                        />
                      </td>
                      <td style={{ padding: "6px 6px", textAlign: "center", border: CELL_BORDER }}>
                        {formatSum(s.volume)}
                      </td>
                      <td style={{ border: CELL_BORDER }}></td>
                    </tr>
                  );

                  return [...itemRows, subtotalRow];
                })}
                {groups.length > 1 && depthGroups.map((dg, i) => {
                  const ds = summarizeGroup(dg.items);
                  // 종합 심도별 깊이 직접 입력값은 그 심도의 첫 행에 저장한다.
                  const dgFirst = dg.items[0];
                  return (
                    <tr key={`overall-${dg.label}-${i}`} style={{ fontWeight: 600 }}>
                      {i === 0 && (
                        <td
                          rowSpan={depthGroups.length + 1}
                          style={{
                            padding: "8px 6px",
                            textAlign: "center",
                            verticalAlign: "middle",
                            border: CELL_BORDER,
                          }}
                        >
                          종합
                        </td>
                      )}
                      <td style={{ padding: "6px 6px", textAlign: "center", border: CELL_BORDER }}>
                        {dg.label || "-"}
                      </td>
                      <td colSpan={2} style={{ padding: "2px 6px", border: CELL_BORDER }}>
                        <DepthRangeInput
                          value={dgFirst.data.overall_depth_range}
                          auto={autoDepthRange(ds)}
                          onChange={(v) => handleLocalChange(dgFirst.row.id, "overall_depth_range", v)}
                          onBlur={(v) => handleBlurSave(dgFirst.row, "overall_depth_range", v)}
                        />
                      </td>
                      <td style={{ padding: "6px 6px", textAlign: "center", border: CELL_BORDER }}>
                        {formatSum(ds.concern)}
                      </td>
                      <td style={{ padding: "6px 6px", textAlign: "center", border: CELL_BORDER }}>
                        {formatSum(ds.action)}
                      </td>
                      <td style={{ padding: "6px 6px", textAlign: "center", border: CELL_BORDER }}>-</td>
                      <td style={{ padding: "6px 6px", textAlign: "center", border: CELL_BORDER }}>
                        {formatSum(ds.area)}
                      </td>
                      <td style={{ padding: "6px 6px", textAlign: "center", border: CELL_BORDER }}>
                        {formatSum(ds.volume)}
                      </td>
                      <td style={{ border: CELL_BORDER }}></td>
                    </tr>
                  );
                })}
                {groups.length > 1 && (
                  <tr style={{ fontWeight: 700 }}>
                    <td style={{ padding: "8px 6px", textAlign: "center", border: CELL_BORDER }}>
                      합계
                    </td>
                    <td colSpan={2} style={{ padding: "2px 6px", border: CELL_BORDER }}>
                      {/* 전체 합계 깊이 직접 입력값은 표의 맨 첫 행에 저장한다. */}
                      <DepthRangeInput
                        value={(localValues[rows[0].id] || rows[0].row_data).grand_depth_range}
                        auto={autoDepthRange(grandTotal)}
                        onChange={(v) => handleLocalChange(rows[0].id, "grand_depth_range", v)}
                        onBlur={(v) => handleBlurSave(rows[0], "grand_depth_range", v)}
                        bold
                      />
                    </td>
                    <td style={{ padding: "8px 6px", textAlign: "center", border: CELL_BORDER }}>
                      {formatSum(grandTotal.concern)}
                    </td>
                    <td style={{ padding: "8px 6px", textAlign: "center", border: CELL_BORDER }}>
                      {formatSum(grandTotal.action)}
                    </td>
                    <td style={{ textAlign: "center", border: CELL_BORDER }}>—</td>
                    <td style={{ padding: "8px 6px", textAlign: "center", border: CELL_BORDER }}>
                      {formatSum(grandAreaTotal)}
                    </td>
                    <td style={{ padding: "8px 6px", textAlign: "center", border: CELL_BORDER }}>
                      {formatSum(grandTotal.volume)}
                    </td>
                    <td style={{ border: CELL_BORDER }}></td>
                  </tr>
                )}
              </>
            )}
          </tbody>
        </table>
      </div>

      <button
        className="btn-secondary"
        style={{ marginTop: 12 }}
        onClick={() => addRow({})}
      >
        + 새 오염물질 추가
      </button>

      <div style={{ fontSize: 14, color: "var(--color-text-muted)", marginTop: 12 }}>
        셀 색상: <span className="badge badge-yellow" style={{ marginRight: 6 }}>우려기준 초과</span>
        <span className="badge badge-red">대책기준 초과</span>
      </div>
      <div style={{ fontSize: 13, color: "var(--color-text-muted)", marginTop: 4 }}>
        최고농도는 오염물질명·지역등급(사건 정보)을 기준으로 「토양환경보전법 시행규칙」 별표3(우려기준)·별표7(대책기준)과
        자동 비교해 색이 표시돼요. {zone ? "" : "지역등급이 입력되지 않아 지금은 자동 판정이 꺼져 있어요."}
      </div>
      <div style={{ fontSize: 13, color: "var(--color-text-muted)", marginTop: 6 }}>
        1) 오염면적(m²): 각 심도별 중첩부분을 감안한 넓이로, 물질별 합계 칸에 직접 입력　2) 오염량(m³): 심도별 오염량의 합
      </div>
      <div style={{ fontSize: 13, color: "var(--color-text-muted)", marginTop: 4 }}>
        합계·종합 행의 깊이(m)는 비워두면 시작·끝 깊이로 자동계산되고(흐린 글씨), 칸을 누르면 그 값이 채워져서 바로 고칠 수 있어요. 고친 값이 보고서에 들어가요.
      </div>
    </div>
  );
}
