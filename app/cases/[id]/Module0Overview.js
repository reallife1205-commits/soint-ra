"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { OVERVIEW_CATEGORY, RETIRED_OVERVIEW_CATEGORY, mergeOverviewData } from "@/lib/overviewRow";
import { useModuleRows } from "@/lib/useModuleRows";
import { currentOwnerNames } from "@/lib/currentOwner";
import CategorizedRowsTable from "./CategorizedRowsTable";

const PROGRESS_FIELDS = [
  { key: "date", label: "일자", placeholder: "예: '24.6월 ~ '25.12월", width: 160 },
  { key: "description", label: "내용" },
];

// 천 단위 쉼표(예: "1,250")가 있으면 parseFloat가 1로 읽어버려서 먼저 제거한다.
function toNum(v) {
  const n = parseFloat(String(v ?? "").replace(/,/g, ""));
  return isNaN(n) ? 0 : n;
}
function toNumOrNull(v) {
  const n = parseFloat(String(v ?? "").replace(/,/g, ""));
  return v === null || v === undefined || v === "" || isNaN(n) ? null : n;
}
function formatSum(n) {
  return Number(Math.round(n * 100) / 100).toLocaleString("ko-KR", { maximumFractionDigits: 2 });
}

export default function Module0Overview({ caseId, onAddressUpdated }) {
  const [rowId, setRowId] = useState(null);
  const [form, setForm] = useState({
    advisory_subject: "",
    application_number: "",
    investigation_start: "",
    investigation_end: "",
    sido_opinion: "",
    responsible_party_opinion_type: "의견서",
    responsible_party_opinion_other: "",
    responsible_party_opinion_text: "",
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const { rows: ownershipRows } = useModuleRows(caseId, 3);
  const currentOwners = currentOwnerNames(ownershipRows.map((r) => r.row_data));

  const { rows: contaminationRows } = useModuleRows(caseId, 1);
  const contaminationData = contaminationRows.map((r) => r.row_data).filter((d) => d.contaminant);
  const substances = Array.from(new Set(contaminationData.map((d) => d.contaminant).filter(Boolean)));
  const contaminationTotals = contaminationData.reduce(
    (acc, d) => {
      acc.area += toNum(d.area);
      acc.volume += toNum(d.volume);
      const c = toNumOrNull(d.max_concentration);
      if (c !== null && (acc.maxConc === null || c > acc.maxConc)) acc.maxConc = c;
      const s = toNumOrNull(d.depth_start);
      if (s !== null && (acc.minStart === null || s < acc.minStart)) acc.minStart = s;
      const e = toNumOrNull(d.depth_end);
      if (e !== null && (acc.maxEnd === null || e > acc.maxEnd)) acc.maxEnd = e;
      return acc;
    },
    { area: 0, volume: 0, maxConc: null, minStart: null, maxEnd: null }
  );
  const contaminationRangeText =
    contaminationTotals.area || contaminationTotals.volume || contaminationTotals.minStart !== null
      ? `면적 : ${formatSum(contaminationTotals.area)} ㎡, 부피 : ${formatSum(contaminationTotals.volume)} ㎥, 심도 : ${
          contaminationTotals.minStart !== null && contaminationTotals.maxEnd !== null
            ? `${contaminationTotals.minStart} ~ ${contaminationTotals.maxEnd} m`
            : "-"
        }`
      : "-";

  const [error, setError] = useState("");
  // 저장은 하나씩 차례로 한다. 첫 저장(insert)이 끝나기 전에 다음 칸에서 또 저장하면 행이 두 개 생겼다.
  const pending = useRef(Promise.resolve());
  // 대기열에서 나중에 실행되는 저장이 그 시점의 행 id를 읽도록 ref로 둔다.
  const rowIdRef = useRef(null);
  // 불러오기가 실패했으면 빈 칸을 저장해 기존 내용을 덮거나 행을 또 만들지 않도록 저장을 막는다.
  const loadFailed = useRef(false);

  // 개요 행을 모두 읽어 합친다(lib/overviewRow.js 설명 참고). 행이 여러 개면 합친 내용을 가장 최근 행에
  // 저장하고 나머지는 지우지 않고 category만 바꿔서, 다음부터는 행 하나만 보이게 한다.
  async function fetchOverviewRows() {
    return supabase
      .from("module_rows")
      .select("id, row_data, updated_at")
      .eq("case_id", caseId)
      .eq("module_number", 0)
      .contains("row_data", { category: OVERVIEW_CATEGORY })
      .order("updated_at", { ascending: true, nullsFirst: true });
  }

  useEffect(() => {
    async function load() {
      const { data, error: loadError } = await fetchOverviewRows();
      if (loadError) {
        loadFailed.current = true;
        setError(`1장 개요를 불러오지 못했어요: ${loadError.message} — 새로고침해 주세요. (빈 칸에 다시 쓰면 저장되지 않아요)`);
        setLoading(false);
        return;
      }
      const rows = data || [];
      if (rows.length) {
        const merged = mergeOverviewData(rows.map((r) => r.row_data));
        const keep = rows[rows.length - 1];
        rowIdRef.current = keep.id;
        setRowId(keep.id);
        setForm((f) => ({ ...f, ...merged }));
        if (rows.length > 1) {
          const { error: mergeError } = await supabase
            .from("module_rows")
            .update({ row_data: merged, updated_at: new Date().toISOString() })
            .eq("id", keep.id);
          if (!mergeError) {
            for (const r of rows.slice(0, -1)) {
              await supabase
                .from("module_rows")
                .update({ row_data: { ...r.row_data, category: RETIRED_OVERVIEW_CATEGORY } })
                .eq("id", r.id);
            }
          }
        }
      }
      setLoading(false);
    }
    load();
  }, [caseId]);

  function updateField(key, value) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  // 자문대상에 부지 주소를 적어 쓰는 경우가 많아서, 저장할 때 안건의 실제 주소(상단 헤더,
  // 지도/좌표 계산에 쓰이는 cases.address)도 같은 값으로 함께 맞춰준다.
  async function handleAdvisorySubjectBlur() {
    await handleBlurSave();
    await supabase.from("cases").update({ address: form.advisory_subject || null }).eq("id", caseId);
    onAddressUpdated?.(form.advisory_subject);
  }

  function handleBlurSave(overrides = {}) {
    const newData = { ...form, ...overrides, category: OVERVIEW_CATEGORY };
    pending.current = pending.current.then(() => saveOverview(newData));
    return pending.current;
  }

  // 예전엔 저장 실패를 무시해서, 안 됐는데도 된 것처럼 보였다. 이제 실패하면 화면에 알린다.
  async function saveOverview(newData) {
    if (loadFailed.current) return;
    setSaving(true);
    setError("");
    const updated_at = new Date().toISOString();
    let saveError;

    if (!rowIdRef.current) {
      // 같은 안건을 다른 탭에서 먼저 저장했으면 그 행을 쓴다(새 행을 또 만들지 않게).
      const { data: existing } = await fetchOverviewRows();
      const latest = existing?.[existing.length - 1];
      if (latest) rowIdRef.current = latest.id;
    }

    if (rowIdRef.current) {
      ({ error: saveError } = await supabase
        .from("module_rows")
        .update({ row_data: newData, updated_at })
        .eq("id", rowIdRef.current));
    } else {
      const { data, error: insertError } = await supabase
        .from("module_rows")
        .insert([{ case_id: caseId, module_number: 0, row_order: 0, row_data: newData, updated_at }])
        .select()
        .single();
      saveError = insertError;
      if (data) rowIdRef.current = data.id;
    }
    if (rowIdRef.current) setRowId(rowIdRef.current);
    setSaving(false);
    if (saveError) setError(`저장하지 못했어요: ${saveError.message} — 잠시 뒤 다시 시도해 주세요.`);
  }

  if (loading) {
    return <div style={{ color: "var(--color-text-muted)" }}>불러오는 중...</div>;
  }

  const labelStyle = { fontSize: 14, color: "var(--color-text-muted)" };
  const inputStyle = {
    width: "100%",
    padding: "8px 10px",
    borderRadius: 8,
    border: "1px solid var(--color-border)",
    marginTop: 4,
    fontSize: 15,
  };
  const readOnlyBoxStyle = (hasValue) => ({
    marginTop: 4,
    padding: "8px 10px",
    borderRadius: 8,
    border: "1px solid var(--color-border)",
    background: "#f6f8f4",
    fontSize: 15,
    color: hasValue ? "var(--color-text)" : "var(--color-text-muted)",
  });

  return (
    <div className="card">
      <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 12 }}>1.1 안건 개요</div>

      <div style={{ marginBottom: 16 }}>
        <label style={labelStyle}>자문대상 (여기 적은 내용이 상단 헤더의 주소로도 함께 저장돼요)</label>
        <input
          value={form.advisory_subject}
          onChange={(e) => updateField("advisory_subject", e.target.value)}
          onBlur={handleAdvisorySubjectBlur}
          placeholder="예: ○○ 토양정화 계획서(안)에 대한 자문"
          style={inputStyle}
        />
      </div>

      <div style={{ marginBottom: 8 }}>
        <label style={labelStyle}>정화책임자 (3.1 소유 이력에서 취득일이 가장 늦은 현재 소유자, 읽기전용)</label>
        <div style={readOnlyBoxStyle(currentOwners.length)}>
          {currentOwners.length ? currentOwners.join(", ") : "챕터03 소유 이력에서 현재 소유자를 등록하면 여기 표시돼요"}
        </div>
      </div>

      <div style={{ marginTop: 16, marginBottom: 8 }}>
        <label style={labelStyle}>토양오염물질 (챕터01 오염현황 기준, 읽기전용)</label>
        <div style={readOnlyBoxStyle(substances.length)}>
          {substances.length ? substances.join(", ") : "챕터01 오염현황에서 오염물질을 등록하면 여기 표시돼요"}
        </div>
      </div>

      <div style={{ marginTop: 16, marginBottom: 8 }}>
        <label style={labelStyle}>오염물질농도 (챕터01 오염현황 기준, 읽기전용)</label>
        <div style={readOnlyBoxStyle(contaminationTotals.maxConc !== null)}>
          {contaminationTotals.maxConc !== null ? `${formatSum(contaminationTotals.maxConc)} ㎎/㎏ (최고농도)` : "-"}
        </div>
      </div>

      <div style={{ marginTop: 16, marginBottom: 16 }}>
        <label style={labelStyle}>정화범위 (챕터01 오염현황 기준, 읽기전용)</label>
        <div style={readOnlyBoxStyle(contaminationRangeText !== "-")}>{contaminationRangeText}</div>
      </div>

      <div style={{ display: "flex", gap: 16, marginTop: 16, marginBottom: 16 }}>
        <div style={{ flex: 1 }}>
          <label style={labelStyle}>정밀조사 시기 (시작)</label>
          <input
            type="date"
            value={form.investigation_start}
            onChange={(e) => updateField("investigation_start", e.target.value)}
            onBlur={() => handleBlurSave()}
            style={inputStyle}
          />
        </div>
        <div style={{ flex: 1 }}>
          <label style={labelStyle}>정밀조사 시기 (종료)</label>
          <input
            type="date"
            value={form.investigation_end}
            onChange={(e) => updateField("investigation_end", e.target.value)}
            onBlur={() => handleBlurSave()}
            style={inputStyle}
          />
        </div>
      </div>

      <div style={{ marginBottom: 16 }}>
        <label style={labelStyle}>신청서</label>
        <input
          value={form.application_number}
          onChange={(e) => updateField("application_number", e.target.value)}
          onBlur={() => handleBlurSave()}
          placeholder="예: 안산시청 산단환경과-10784 (2025.7.24.)"
          style={inputStyle}
        />
      </div>

      <hr style={{ margin: "20px 0", border: "none", borderTop: "1px solid var(--color-border)" }} />

      <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 12 }}>1.2 추진 경과</div>
      <CategorizedRowsTable
        caseId={caseId}
        moduleNumber={0}
        category="progress"
        fields={PROGRESS_FIELDS}
        emptyText="추진 경과 없음 — 아래 버튼으로 추가하세요"
      />

      <hr style={{ margin: "20px 0", border: "none", borderTop: "1px solid var(--color-border)" }} />

      <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 12 }}>
        1.3 정화책임자에 대한 시·도지사 검토의견서
      </div>
      <textarea
        value={form.sido_opinion}
        onChange={(e) => updateField("sido_opinion", e.target.value)}
        onBlur={() => handleBlurSave()}
        placeholder="시·도지사 또는 시·군·구의 검토의견을 입력하세요."
        rows={4}
        style={{ ...inputStyle, resize: "vertical" }}
      />

      <hr style={{ margin: "20px 0", border: "none", borderTop: "1px solid var(--color-border)" }} />

      <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 12 }}>1.4 정화책임자 의견</div>
      <div style={{ display: "flex", gap: 16, alignItems: "center", marginBottom: 10 }}>
        <label style={{ fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
          <input
            type="radio"
            name="responsible_party_opinion_type"
            checked={form.responsible_party_opinion_type === "의견서"}
            onChange={() => {
              updateField("responsible_party_opinion_type", "의견서");
              handleBlurSave({ responsible_party_opinion_type: "의견서" });
            }}
          />
          의견서
        </label>
        <label style={{ fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
          <input
            type="radio"
            name="responsible_party_opinion_type"
            checked={form.responsible_party_opinion_type === "기타"}
            onChange={() => {
              updateField("responsible_party_opinion_type", "기타");
              handleBlurSave({ responsible_party_opinion_type: "기타" });
            }}
          />
          기타
        </label>
        {form.responsible_party_opinion_type === "기타" && (
          <input
            value={form.responsible_party_opinion_other}
            onChange={(e) => updateField("responsible_party_opinion_other", e.target.value)}
            onBlur={() => handleBlurSave()}
            placeholder="기타 내용"
            style={{ ...inputStyle, marginTop: 0, flex: 1 }}
          />
        )}
      </div>
      <textarea
        value={form.responsible_party_opinion_text}
        onChange={(e) => updateField("responsible_party_opinion_text", e.target.value)}
        onBlur={() => handleBlurSave()}
        placeholder="정화책임자 의견 내용을 입력하세요."
        rows={4}
        style={{ ...inputStyle, resize: "vertical" }}
      />

      {saving && (
        <div style={{ fontSize: 14, color: "var(--color-text-muted)", marginTop: 10 }}>
          저장 중...
        </div>
      )}
      {error && (
        <div role="alert" style={{ fontSize: 14, color: "var(--color-badge-red-text, #c0392b)", marginTop: 10 }}>
          {error}
        </div>
      )}
    </div>
  );
}
