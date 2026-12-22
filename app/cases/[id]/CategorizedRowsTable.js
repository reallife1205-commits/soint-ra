"use client";

import { useEffect, useState } from "react";
import { useModuleRows } from "@/lib/useModuleRows";
import { parsePastedTable, htmlTableToTsv } from "@/lib/pasteTable";

// pasteImport: true면 "붙여넣기로 추가" — 다른 화면(예: 팩토리온 조회 결과)의 표를 복사해 붙이면
// fields의 label/aliases로 칸을 맞춰 한 번에 행을 추가한다.
// copyFill: { at, pairs: [[원본 key,대상 key], ...], label, bulkLabel } — 대상 칸(at)이 비어 있고 원본이 있으면
// 그 칸 안에 버튼을 보여 주고, 누르면 원본 값을 대상 칸에 한 번 복사한다(3.1 "소유자와 같음").
// 복사한 뒤에는 그냥 글자라 따로 고칠 수 있다. 표 위 bulkLabel 버튼은 빈 행 전부에 같은 일을 한다.
export default function CategorizedRowsTable({ caseId, moduleNumber, category, fields, emptyText, pasteImport = false, copyFill = null, onRowsChanged }) {
  const { rows: allRows, loading, addRow, addRows, updateRow, deleteRow } = useModuleRows(
    caseId,
    moduleNumber
  );
  const rows = allRows.filter((r) => r.row_data.category === category);

  const [localValues, setLocalValues] = useState({});
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pasteMessage, setPasteMessage] = useState("");

  const pastePreview = pasteText.trim() ? parsePastedTable(pasteText, fields) : { rows: [], headerFound: false };

  async function handlePasteAdd() {
    if (!pastePreview.rows.length) return;
    const { error } = await addRows(pastePreview.rows.map((d) => ({ category, ...d })));
    if (error) {
      setPasteMessage(`추가하지 못했어요: ${error.message}`);
      return;
    }
    setPasteMessage(`${pastePreview.rows.length}행을 추가했어요.`);
    setPasteText("");
    setPasteOpen(false);
  }

  useEffect(() => {
    const next = {};
    rows.forEach((row) => {
      next[row.id] = { ...row.row_data };
    });
    setLocalValues(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allRows]);

  function handleLocalChange(rowId, key, value) {
    setLocalValues((prev) => ({
      ...prev,
      [rowId]: { ...prev[rowId], [key]: value },
    }));
  }

  // field.fallback(row_data): 그 칸에 아직 저장된 값이 없을 때 대신 보여 줄 값(예전 칸에서 읽은 값).
  // 행을 저장할 때 원래 행 기준으로 굳혀 둔다 — 안 그러면 다른 칸을 고친 뒤 fallback 결과가 바뀔 수 있다.
  function displayValue(localRow, f) {
    if (localRow[f.key] != null) return localRow[f.key];
    return f.fallback ? f.fallback(localRow) : "";
  }

  // fallback으로만 보이던 값을 실제 칸에 굳힌다(저장할 때 쓰는 규칙)
  function withFallbacks(data, original) {
    let next = data;
    fields.forEach((f) => {
      if (f.fallback && next[f.key] == null) next = { ...next, [f.key]: f.fallback(original) };
    });
    return next;
  }

  function handleBlurSave(row, key) {
    const newData = withFallbacks(localValues[row.id] || row.row_data, row.row_data);
    if (JSON.stringify(newData) !== JSON.stringify(row.row_data)) {
      updateRow(row.id, newData);
    }
  }

  // ── copyFill (소유자와 같음) ──
  const [copying, setCopying] = useState(false);
  const [copyMessage, setCopyMessage] = useState("");
  const fieldByKey = Object.fromEntries(fields.map((f) => [f.key, f]));
  const valueOf = (localRow, key) => String(displayValue(localRow, fieldByKey[key] || { key }) || "").trim();
  function canCopy(localRow) {
    if (!copyFill) return false;
    const atPair = copyFill.pairs.find(([, to]) => to === copyFill.at);
    return !valueOf(localRow, copyFill.at) && !!atPair && !!valueOf(localRow, atPair[0]);
  }
  // 대상 칸이 이미 채워져 있으면(예: 점유 기간만 먼저 적은 경우) 그 칸은 덮어쓰지 않는다
  function copiedData(row) {
    const localRow = localValues[row.id] || row.row_data;
    let next = withFallbacks(localRow, row.row_data);
    copyFill.pairs.forEach(([from, to]) => {
      if (!valueOf(next, to) && valueOf(next, from)) next = { ...next, [to]: valueOf(next, from) };
    });
    return next;
  }
  async function copyOne(row) {
    setCopyMessage("");
    const { error } = await updateRow(row.id, copiedData(row));
    if (error) setCopyMessage(`복사하지 못했어요: ${error.message}`);
    onRowsChanged?.();
  }
  const copyTargets = copyFill ? rows.filter((r) => canCopy(localValues[r.id] || r.row_data)) : [];
  async function copyAll() {
    setCopying(true);
    setCopyMessage("");
    for (const row of copyTargets) {
      const { error } = await updateRow(row.id, copiedData(row));
      if (error) {
        setCopyMessage(`복사하지 못했어요: ${error.message}`);
        break;
      }
    }
    setCopying(false);
    onRowsChanged?.();
  }

  return (
    <div>
      {copyFill && copyTargets.length > 0 && (
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 10, fontSize: 14 }}>
          <button className="btn-secondary" onClick={copyAll} disabled={copying}>
            {copying ? "채우는 중..." : `${copyFill.bulkLabel} (${copyTargets.length}행)`}
          </button>
          {copyFill.bulkHint && <span style={{ color: "var(--color-text-muted)" }}>{copyFill.bulkHint}</span>}
        </div>
      )}
      {copyMessage && (
        <div style={{ fontSize: 14, color: "var(--color-badge-red-text)", marginBottom: 8 }}>{copyMessage}</div>
      )}
      <div style={{ overflowX: "auto" }}>
        <table
          style={{
            width: "100%",
            tableLayout: fields.some((f) => f.width) ? "fixed" : "auto",
            borderCollapse: "collapse",
            fontSize: 15,
          }}
        >
          <thead>
            <tr style={{ background: "#f6f8f4" }}>
              {fields.map((f) => (
                <th
                  key={f.key}
                  style={{
                    width: f.width,
                    textAlign: "center",
                    padding: "10px 8px",
                    borderBottom: "1px solid var(--color-border)",
                    fontWeight: 600,
                    color: "var(--color-text-muted)",
                  }}
                >
                  {f.label}
                </th>
              ))}
              <th style={{ width: 40 }}></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={fields.length + 1} style={{ padding: 20, textAlign: "center", color: "var(--color-text-muted)" }}>
                  불러오는 중...
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={fields.length + 1} style={{ padding: 20, textAlign: "center", color: "var(--color-text-muted)" }}>
                  {emptyText}
                </td>
              </tr>
            ) : (
              rows.map((row) => {
                const localRow = localValues[row.id] || row.row_data;
                return (
                  <tr key={row.id} style={{ borderBottom: "1px solid var(--color-border)" }}>
                    {fields.map((f) => (
                      <td key={f.key} style={{ padding: "4px 6px", position: "relative" }}>
                        {copyFill && copyFill.at === f.key && canCopy(localRow) && (
                          <button
                            onClick={() => copyOne(row)}
                            title={copyFill.title || copyFill.label}
                            style={{
                              position: "absolute",
                              right: 6,
                              top: "50%",
                              transform: "translateY(-50%)",
                              border: "1px solid var(--color-border)",
                              borderRadius: 6,
                              background: "white",
                              color: "var(--color-text-muted)",
                              fontSize: 12,
                              padding: "2px 6px",
                              cursor: "pointer",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {copyFill.label}
                          </button>
                        )}
                        {f.type === "date" ? (
                          <input
                            type="date"
                            value={localRow[f.key] || ""}
                            onChange={(e) => handleLocalChange(row.id, f.key, e.target.value)}
                            onBlur={() => handleBlurSave(row, f.key)}
                            style={{
                              width: "100%",
                              border: "none",
                              background: "transparent",
                              padding: "6px 4px",
                              fontSize: 15,
                            }}
                          />
                        ) : (
                          <input
                            value={displayValue(localRow, f) || ""}
                            onChange={(e) => handleLocalChange(row.id, f.key, e.target.value)}
                            onBlur={() => handleBlurSave(row, f.key)}
                            placeholder={f.placeholder || ""}
                            style={{
                              width: "100%",
                              border: "none",
                              background: "transparent",
                              padding: "6px 4px",
                              fontSize: 15,
                            }}
                          />
                        )}
                      </td>
                    ))}
                    <td>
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
              })
            )}
          </tbody>
        </table>
      </div>

      <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 12 }}>
        <button className="btn-secondary" onClick={() => addRow({ category })}>
          + 행 추가
        </button>
        {pasteImport && (
          <button
            className="btn-secondary"
            onClick={() => {
              setPasteOpen((o) => !o);
              setPasteMessage("");
            }}
          >
            📋 붙여넣기로 추가
          </button>
        )}
        {pasteMessage && <span style={{ fontSize: 14, color: "var(--color-text-muted)" }}>{pasteMessage}</span>}
      </div>

      {pasteImport && pasteOpen && (
        <div style={{ marginTop: 12, padding: 12, borderRadius: 8, background: "var(--color-surface-alt)" }}>
          <div style={{ fontSize: 14, color: "var(--color-text-muted)", marginBottom: 8 }}>
            조회 결과 표를 머리글(제목 줄)까지 드래그해 복사한 뒤 아래에 붙여 넣으세요. 머리글이 없으면{" "}
            {fields.map((f) => f.label).join(" · ")} 순서로 읽어요.
          </div>
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            onPaste={(e) => {
              // 화면 표를 복사하면 일반 텍스트는 "한 칸 = 한 줄"로 올 때가 있어(팩토리온), 같이 담긴 HTML 표로 칸을 나눈다
              const tsv = htmlTableToTsv(e.clipboardData?.getData("text/html"));
              if (tsv) {
                e.preventDefault();
                setPasteText(tsv);
              }
            }}
            rows={6}
            placeholder="여기에 붙여넣기 (Ctrl+V)"
            style={{
              width: "100%",
              padding: 10,
              borderRadius: 6,
              border: "1px solid var(--color-border)",
              fontSize: 14,
              fontFamily: "inherit",
              boxSizing: "border-box",
              background: "white",
            }}
          />
          {pastePreview.rows.length > 0 && (
            <div style={{ marginTop: 8, overflowX: "auto" }}>
              <div style={{ fontSize: 14, marginBottom: 4 }}>
                미리보기 {pastePreview.rows.length}행
                {pastePreview.headerFound ? " (머리글로 칸을 맞췄어요)" : " (머리글이 없어 순서대로 읽었어요)"}
              </div>
              {pastePreview.warning && (
                <div style={{ fontSize: 13, color: "var(--color-badge-red-text)", marginBottom: 4 }}>
                  ⚠ {pastePreview.warning}
                </div>
              )}
              <table style={{ borderCollapse: "collapse", fontSize: 13, background: "white", width: "100%" }}>
                <thead>
                  <tr>
                    {fields.map((f) => (
                      <th key={f.key} style={{ textAlign: "left", padding: "4px 6px", borderBottom: "1px solid var(--color-border)" }}>
                        {f.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pastePreview.rows.map((r, i) => (
                    <tr key={i}>
                      {fields.map((f) => (
                        <td key={f.key} style={{ padding: "4px 6px", borderBottom: "1px solid var(--color-border)" }}>
                          {r[f.key] || <span style={{ color: "var(--color-text-muted)" }}>-</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button className="btn-primary" onClick={handlePasteAdd} disabled={!pastePreview.rows.length}>
              {pastePreview.rows.length ? `${pastePreview.rows.length}행 추가` : "추가"}
            </button>
            <button
              className="btn-secondary"
              onClick={() => {
                setPasteOpen(false);
                setPasteText("");
              }}
            >
              취소
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
