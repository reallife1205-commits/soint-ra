"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import HeadedTextEditor from "./HeadedTextEditor";
import { loadSingleRow, findLatestRowId } from "@/lib/overviewRow";

export default function ChecklistJudgmentForm({
  caseId,
  moduleNumber,
  category,
  checklistOptions,
  radioField,
  summaryLabel = "판단 내용",
  summaryPlaceholder = "",
  summaryRows = 4,
  headingBold = false,
  draftEndpoint,
  // exampleText: 그대로 써도 되는 일반 문장일 때만 준다(다른 사건 사실이 담긴 예시는 주지 말 것).
  // 글 칸이 비어 있으면 "예시 문구 넣기" 버튼이 보이고, 누르면 이 문장이 칸에 들어간다.
  // exampleRadio: 주면 라디오가 그 값일 때만 버튼을 보인다(예: 약정 "없음"일 때만 "확인되지 않음" 문장).
  exampleText,
  exampleRadio,
}) {
  const [rowId, setRowId] = useState(null);
  const [checked, setChecked] = useState({});
  const [otherText, setOtherText] = useState("");
  const [radioValue, setRadioValue] = useState(radioField?.options?.[0] || "");
  const [summary, setSummary] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState("");
  // 마지막으로 불러오거나 저장한 내용. 바뀐 게 없으면 저장하지 않는다 — 같은 화면이 다른 탭에 예전
  // 내용으로 열려 있을 때, 그 탭에서 입력칸을 눌렀다 나오기만 해도 예전 내용으로 덮어써지던 문제 방지.
  const lastSaved = useRef(null);

  const [error, setError] = useState("");
  // 저장은 하나씩 차례로(첫 저장이 끝나기 전에 또 저장하면 행이 두 개 생겼다), 행 id는 ref로 최신 값을 읽는다.
  const pending = useRef(Promise.resolve());
  const rowIdRef = useRef(null);
  const loadFailed = useRef(false);
  const rowKey = { caseId, moduleNumber, category };

  useEffect(() => {
    async function load() {
      // 예전엔 maybeSingle()이라 행이 두 개 이상 생긴 안건(2026-12·15의 3.1·3.5)은 오류가 나서 빈 칸으로 보였다.
      // 이제 모두 읽어 합치고 하나로 정리한다(lib/overviewRow.js).
      const { rowId: id, data: rowData, error: loadError } = await loadSingleRow(supabase, rowKey);
      if (loadError) {
        loadFailed.current = true;
        setError(`불러오지 못했어요: ${loadError.message} — 새로고침해 주세요. (빈 칸에 다시 쓰면 저장되지 않아요)`);
        setLoading(false);
        return;
      }
      rowIdRef.current = id;
      const data = id ? { id, row_data: rowData } : null;

      if (data) {
        setRowId(data.id);
        setChecked(data.row_data.checked || {});
        setOtherText(data.row_data.other_text || "");
        setSummary(data.row_data.summary || "");
        if (radioField) setRadioValue(data.row_data[radioField.key] || radioField.options[0]);
        lastSaved.current = JSON.stringify(
          buildData({
            checked: data.row_data.checked || {},
            other_text: data.row_data.other_text || "",
            summary: data.row_data.summary || "",
            ...(radioField ? { [radioField.key]: data.row_data[radioField.key] || radioField.options[0] } : {}),
          })
        );
      } else {
        lastSaved.current = JSON.stringify(buildData({ checked: {}, other_text: "", summary: "" }));
      }
      setLoading(false);
    }
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, moduleNumber, category]);

  function buildData(overrides = {}) {
    return {
      category,
      checked,
      other_text: otherText,
      summary,
      ...(radioField ? { [radioField.key]: radioValue } : {}),
      ...overrides,
    };
  }

  function save(overrides = {}) {
    const newData = buildData(overrides);
    pending.current = pending.current.then(() => saveData(newData));
    return pending.current;
  }

  // 예전엔 저장 실패를 무시해서 안 됐는데도 된 것처럼 보였다. 이제 실패하면 화면에 알린다.
  async function saveData(newData) {
    if (loadFailed.current) return;
    const snapshot = JSON.stringify(newData);
    if (snapshot === lastSaved.current) return;
    setSaving(true);
    setError("");
    const updated_at = new Date().toISOString();
    let saveError;

    // 다른 탭 등에서 먼저 만든 행이 있으면 그걸 쓴다(새 행을 또 만들지 않게)
    if (!rowIdRef.current) rowIdRef.current = await findLatestRowId(supabase, rowKey);

    if (rowIdRef.current) {
      ({ error: saveError } = await supabase
        .from("module_rows")
        .update({ row_data: newData, updated_at })
        .eq("id", rowIdRef.current));
    } else {
      const { data, error: insertError } = await supabase
        .from("module_rows")
        .insert([{ case_id: caseId, module_number: moduleNumber, row_order: 0, row_data: newData, updated_at }])
        .select()
        .single();
      saveError = insertError;
      if (data) rowIdRef.current = data.id;
    }
    if (rowIdRef.current) setRowId(rowIdRef.current);
    setSaving(false);
    if (saveError) {
      setError(`저장하지 못했어요: ${saveError.message} — 잠시 뒤 다시 시도해 주세요.`);
      return;
    }
    lastSaved.current = snapshot;
  }

  // "AI 초안 작성" — 이 안건 자료로 초안을 받아 입력칸에 넣고 바로 저장한다. 이미 쓴 내용은 확인 후에만 바꾼다.
  async function writeDraft() {
    if (summary.trim() && !window.confirm("지금 입력된 내용을 AI 초안으로 바꿀까요?")) return;
    setDrafting(true);
    setDraftError("");
    try {
      const res = await fetch(draftEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ caseId }),
      });
      const data = await res.json();
      if (!res.ok || !data.draft) throw new Error(data.error || "AI 초안 작성 중 문제가 발생했어요");
      setSummary(data.draft);
      await save({ summary: data.draft });
    } catch (e) {
      setDraftError(e.message);
    }
    setDrafting(false);
  }

  function toggleCheck(key) {
    const next = { ...checked, [key]: !checked[key] };
    setChecked(next);
    save({ checked: next });
  }

  if (loading) {
    return <div style={{ color: "var(--color-text-muted)" }}>불러오는 중...</div>;
  }

  const inputStyle = {
    width: "100%",
    padding: "8px 10px",
    borderRadius: 8,
    border: "1px solid var(--color-border)",
    marginTop: 4,
    fontSize: 15,
  };

  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, marginBottom: 14 }}>
        {checklistOptions.map((opt) => (
          <label key={opt.key} style={{ fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" checked={!!checked[opt.key]} onChange={() => toggleCheck(opt.key)} />
            {opt.label}
          </label>
        ))}
        <label style={{ fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
          <input type="checkbox" checked={!!checked.other} onChange={() => toggleCheck("other")} />
          기타
        </label>
        {checked.other && (
          <input
            value={otherText}
            onChange={(e) => setOtherText(e.target.value)}
            onBlur={() => save()}
            placeholder="기타 내용"
            style={{ ...inputStyle, marginTop: 0, width: 220 }}
          />
        )}
      </div>

      {radioField && (
        <div style={{ display: "flex", gap: 16, marginBottom: 14 }}>
          <span style={{ fontSize: 15, color: "var(--color-text-muted)" }}>{radioField.label}</span>
          {radioField.options.map((opt) => (
            <label key={opt} style={{ fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
              <input
                type="radio"
                name={`${category}-${radioField.key}`}
                checked={radioValue === opt}
                onChange={() => {
                  setRadioValue(opt);
                  save({ [radioField.key]: opt });
                }}
              />
              {opt}
            </label>
          ))}
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <label style={{ fontSize: 14, color: "var(--color-text-muted)" }}>{summaryLabel}</label>
        <div style={{ display: "flex", gap: 8 }}>
        {exampleText && !summary.trim() && (!exampleRadio || radioValue === exampleRadio) && (
          <button
            type="button"
            className="btn-secondary"
            title={exampleText}
            onClick={() => {
              setSummary(exampleText);
              save({ summary: exampleText });
            }}
          >
            예시 문구 넣기
          </button>
        )}
        {draftEndpoint && (
          <button type="button" className="btn-secondary" onClick={writeDraft} disabled={drafting}>
            {drafting ? "작성 중..." : "✨ AI 초안 작성"}
          </button>
        )}
        </div>
      </div>
      {draftError && (
        <div style={{ fontSize: 14, color: "var(--color-badge-red-text)", marginTop: 4 }}>{draftError}</div>
      )}
      {headingBold ? (
        <HeadedTextEditor
          value={summary}
          onChange={setSummary}
          onBlur={() => save()}
          placeholder={summaryPlaceholder}
          rows={summaryRows}
          style={inputStyle}
        />
      ) : (
        <textarea
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          onBlur={() => save()}
          placeholder={summaryPlaceholder}
          rows={summaryRows}
          style={{ ...inputStyle, resize: "vertical" }}
        />
      )}

      {saving && (
        <div style={{ fontSize: 14, color: "var(--color-text-muted)", marginTop: 6 }}>
          저장 중...
        </div>
      )}
      {error && (
        <div role="alert" style={{ fontSize: 14, color: "var(--color-badge-red-text)", marginTop: 6 }}>
          {error}
        </div>
      )}
    </div>
  );
}
