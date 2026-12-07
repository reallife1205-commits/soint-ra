"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { supabase } from "@/lib/supabaseClient";
import { loadSingleRow } from "@/lib/overviewRow";
import { SUBSTANCE_GROUPS } from "@/lib/substances";
import { CONCERN_STANDARDS, parseRegionGrade } from "@/lib/soilStandards";
import ImageGallery from "./ImageGallery";
import ReportNarrativeCard from "./ReportNarrativeCard";
import {
  SURROUNDING_STATUS_CATEGORY,
  SURROUNDING_SOURCE_OPTIONS,
  defaultSurroundingSources,
  surroundingCheckboxLine,
  buildSurroundingDraft,
  siteCountText,
  countSites,
} from "@/lib/surroundingContaminationDraft";

const MapView = dynamic(() => import("./MapView"), { ssr: false });
const SURROUNDING_MAP_CATEGORY = "surrounding_map";

const SUBSTANCE_LABEL = Object.fromEntries(
  SUBSTANCE_GROUPS.flatMap((g) => g.items)
);
const ORDERED_SUBSTANCE_KEYS = SUBSTANCE_GROUPS.flatMap((g) =>
  g.items.map(([key]) => key)
);

// 토양측정망 표([표2]) 헤더 표기: 샘플 보고서와 동일한 물질명(영문 병기 없이 단일 줄)
const NETWORK_SUBSTANCE_LABEL = {
  cadmium: "카드뮴",
  copper: "구리",
  arsenic: "비소",
  mercury: "수은",
  lead: "납",
  chromium6: "6가크롬",
  zinc: "아연",
  nickel: "니켈",
  organophosphorus: "유기인",
  cyanide: "시안",
  ph: "pH",
  fluorine: "불소",
  pcb: "PCB",
  phenol: "페놀류",
  benzene: "벤젠",
  toluene: "톨루엔",
  ethylbenzene: "에틸벤젠",
  xylene: "크실렌",
  tph: "TPH",
  tce: "TCE",
  pce: "PCE",
  benzoapyrene: "벤조(a)피렌",
};
// 표2는 선택 여부와 무관하게 전 물질(pH 포함 22개)을 항상 표시. 순서는 샘플 보고서와 동일하게 맞춤
const NETWORK_SUBSTANCE_KEYS = Object.keys(NETWORK_SUBSTANCE_LABEL);

const CELL_BORDER = "1px solid var(--color-border)";

function toNum(v) {
  // 천 단위 쉼표(예: "1,250")가 있으면 parseFloat가 1로 읽어버려서 먼저 제거한다.
  const n = parseFloat(String(v ?? "").replace(/,/g, ""));
  return v === null || v === undefined || v === "" || isNaN(n) ? null : n;
}

function formatNum(n) {
  return Number(Math.round(n * 100) / 100).toLocaleString("ko-KR", {
    maximumFractionDigits: 2,
  });
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export default function Module2Panel({ caseInfo, onCoordsUpdated }) {
  const [coords, setCoords] = useState(
    caseInfo?.lat && caseInfo?.lon
      ? { lat: caseInfo.lat, lon: caseInfo.lon }
      : null
  );
  const [geocoding, setGeocoding] = useState(false);
  const [geocodeError, setGeocodeError] = useState("");
  const [radius, setRadius] = useState(2);
  const [selected, setSelected] = useState(new Set(["arsenic", "lead"]));
  const [settingsRowId, setSettingsRowId] = useState(null);
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [activeTab, setActiveTab] = useState("지도");
  const [pendingRestore, setPendingRestore] = useState(false);
  const autoSearchTriggered = useRef(false);
  const mapWrapperRef = useRef(null);
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState("");
  const [galleryRefreshKey, setGalleryRefreshKey] = useState(0);

  // 선택한 측정항목·조사반경·검색 여부를 저장해뒀다가, 다시 들어왔을 때
  // "반경 내 데이터 검색" 결과가 그대로 남아있도록 복원함
  useEffect(() => {
    if (!caseInfo?.id) return;
    // 행이 겹쳐 여러 개여도 빈 값이 되지 않게 합쳐서 읽는다(lib/overviewRow.js)
    loadSingleRow(supabase, { caseId: caseInfo.id, moduleNumber: 2, category: "settings" })
      .then(({ rowId, data: rowData }) => {
        const data = rowId ? { id: rowId, row_data: rowData } : null;
        if (data) {
          setSettingsRowId(data.id);
          if (Array.isArray(data.row_data.selected)) {
            setSelected(new Set(data.row_data.selected));
          }
          if (typeof data.row_data.radius === "number") {
            setRadius(data.row_data.radius);
          }
          if (data.row_data.searched) {
            setPendingRestore(true);
          }
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseInfo?.id]);

  async function persistSettings(patch = {}) {
    if (!caseInfo?.id) return;
    const row_data = {
      category: "settings",
      selected: Array.from(patch.selected ?? selected),
      radius: patch.radius ?? radius,
      searched: patch.searched ?? searched,
    };
    if (settingsRowId) {
      await supabase.from("module_rows").update({ row_data, updated_at: new Date().toISOString() }).eq("id", settingsRowId);
    } else {
      const { data } = await supabase
        .from("module_rows")
        .insert([{ case_id: caseInfo.id, module_number: 2, row_order: 0, row_data }])
        .select()
        .single();
      if (data) setSettingsRowId(data.id);
    }
  }

  // 설정에서 검색 이력을 복원했으면 좌표가 준비되는 대로 한 번 자동으로 재검색해서
  // "반경 내 데이터 검색" 버튼을 다시 누르지 않아도 결과가 그대로 보이게 함
  useEffect(() => {
    if (autoSearchTriggered.current || !pendingRestore || !coords) return;
    autoSearchTriggered.current = true;
    handleSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingRestore, coords]);

  async function handleGeocode() {
    if (!caseInfo?.address) return;
    setGeocoding(true);
    setGeocodeError("");
    try {
      const res = await fetch("/api/geocode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: caseInfo.address }),
      });
      const data = await res.json();
      if (data.error) {
        setGeocodeError(data.error);
      } else {
        setCoords({ lat: data.lat, lon: data.lon });
        await supabase
          .from("cases")
          .update({ lat: data.lat, lon: data.lon })
          .eq("id", caseInfo.id);
        onCoordsUpdated?.(data.lat, data.lon);
      }
    } catch (e) {
      setGeocodeError("좌표 변환 중 오류가 발생했어요");
    }
    setGeocoding(false);
  }

  useEffect(() => {
    if (!coords && caseInfo?.address) {
      handleGeocode();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleSubstance(key) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      persistSettings({ selected: next });
      return next;
    });
  }

  async function queryReferenceSoilData(cols, coords, radius) {
    const latDelta = radius / 111;
    const lonDelta = radius / (111 * Math.cos((coords.lat * Math.PI) / 180));
    const selectCols = ["id", "source_type", "address", "lat", "lon", "survey_year", "site_name"]
      .concat(cols)
      .join(",");
    return supabase
      .from("reference_soil_data")
      .select(selectCols)
      .gte("lat", coords.lat - latDelta)
      .lte("lat", coords.lat + latDelta)
      .gte("lon", coords.lon - lonDelta)
      .lte("lon", coords.lon + lonDelta)
      .limit(1000);
  }

  async function handleSearch() {
    if (!coords || selected.size === 0) return;
    setSearching(true);
    setSearched(true);

    // 토양측정망은 선택 여부와 상관없이 전 항목(pH 포함)을 조사하므로 항상 전체 컬럼을 가져와요.
    // pH 컬럼이 아직 없는 환경이면 실패하니, 그럴 땐 pH 없이 다시 조회해서 나머지는 정상 표시해요.
    let { data, error } = await queryReferenceSoilData(
      [...ORDERED_SUBSTANCE_KEYS, "ph"],
      coords,
      radius
    );
    if (error) {
      ({ data } = await queryReferenceSoilData(ORDERED_SUBSTANCE_KEYS, coords, radius));
    }

    const withDistance = (data || [])
      .map((row) => ({
        ...row,
        distance: haversineKm(coords.lat, coords.lon, row.lat, row.lon),
      }))
      .filter((row) => row.distance <= radius)
      .sort((a, b) => a.distance - b.distance);

    setResults(withDistance);
    setSearching(false);
    persistSettings({ radius, searched: true });
  }

  // 이미 한 번 검색한 뒤에는 반경 슬라이더를 움직일 때마다(디바운스 후) 자동으로 다시 검색해요.
  // 그전에는 버튼을 눌러야만 검색됐어서 슬라이더를 옮겨도 측정망/실태조사 건수가 안 바뀌어 보였어요.
  useEffect(() => {
    if (!searched) return;
    const timer = setTimeout(() => {
      handleSearch();
    }, 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [radius]);

  // 지도 화면을 지금 보이는 그대로 캡처해서 저장 — 보고서(hwpx)엔 이 지도를 실시간으로 못 가져와서,
  // 사용자가 원하는 확대/이동 상태로 맞춘 뒤 버튼을 누르면 그 순간 화면을 이미지로 남긴다.
  async function handleCaptureMap() {
    if (!mapWrapperRef.current || !caseInfo?.id) return;
    setCapturing(true);
    setCaptureError("");
    try {
      const html2canvas = (await import("html2canvas")).default;
      // html2canvas는 기본적으로 현재 창 스크롤 위치를 기준으로 캡처 범위를 계산해서, 지도가
      // 화면 위쪽으로 스크롤되어 있으면 윗부분이 잘려 캡처될 수 있다 — 오염현황 테이블
      // 캡처에서 실제로 확인된 문제라 여기도 동일하게 보정한다.
      const canvas = await html2canvas(mapWrapperRef.current, {
        useCORS: true,
        allowTaint: false,
        logging: false,
        scrollX: -window.scrollX,
        scrollY: -window.scrollY,
      });
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("이미지 변환 실패");

      const safeName = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}.png`;
      const filePath = `${caseInfo.id}/module2/${SURROUNDING_MAP_CATEGORY}/${safeName}`;
      const { error: uploadError } = await supabase.storage.from("documents").upload(filePath, blob);
      if (uploadError) throw uploadError;

      const { error: insertError } = await supabase.from("documents").insert([
        {
          case_id: caseInfo.id,
          module_number: 2,
          category: SURROUNDING_MAP_CATEGORY,
          file_name: `주변부지_조사지점_${new Date().toISOString().slice(0, 10)}.png`,
          file_path: filePath,
          file_size: blob.size,
        },
      ]);
      if (insertError) {
        await supabase.storage.from("documents").remove([filePath]);
        throw insertError;
      }
      setGalleryRefreshKey((k) => k + 1);
    } catch (e) {
      setCaptureError(
        "화면 캡처에 실패했어요. 지도 타일이 다른 서버에서 오는 이미지라 브라우저 보안 정책 때문에 막힐 수 있어요. 대신 컴퓨터의 화면 캡처 기능(Windows: Win+Shift+S, Mac: Cmd+Shift+4)으로 캡처한 뒤 아래 갤러리에 직접 올려주세요."
      );
    }
    setCapturing(false);
  }

  const networkResults = results.filter((r) => r.source_type === "측정망");
  const surveyResults = results.filter((r) => r.source_type === "실태조사");

  return (
    <div>
      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontSize: 15 }}>
            📍 {caseInfo?.address}{" "}
            {coords && (
              <span style={{ color: "var(--color-text-muted)" }}>
                ({coords.lat.toFixed(6)}, {coords.lon.toFixed(6)})
              </span>
            )}
          </div>
          <button className="btn-secondary" onClick={handleGeocode} disabled={geocoding}>
            {geocoding ? "변환 중..." : "🔄 좌표 재변환"}
          </button>
        </div>
        {geocodeError && (
          <div style={{ color: "var(--color-badge-red-text)", fontSize: 14, marginTop: 6 }}>
            {geocodeError}
          </div>
        )}

        <div style={{ marginTop: 16 }}>
          <div style={{ fontSize: 15, marginBottom: 6 }}>
            조사 반경 <strong>{radius}km</strong>
          </div>
          <input
            type="range"
            min={1}
            max={10}
            step={0.5}
            value={radius}
            onChange={(e) => setRadius(parseFloat(e.target.value))}
            style={{ width: "100%" }}
          />
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 10 }}>
          측정항목 선택
        </div>
        {SUBSTANCE_GROUPS.map((group) => (
          <div key={group.label} style={{ marginBottom: 10 }}>
            <div style={{ fontSize: 14, color: "var(--color-text-muted)", marginBottom: 4 }}>
              {group.label}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 16px" }}>
              {group.items.map(([key, label]) => (
                <label
                  key={key}
                  style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 15 }}
                >
                  <input
                    type="checkbox"
                    checked={selected.has(key)}
                    onChange={() => toggleSubstance(key)}
                  />
                  {label}
                </label>
              ))}
            </div>
          </div>
        ))}
        <div style={{ fontSize: 14, color: "var(--color-text-muted)", marginTop: 8 }}>
          선택됨 ({selected.size}개):{" "}
          {Array.from(selected).map((k) => SUBSTANCE_LABEL[k]).join(", ") || "없음"}
        </div>
      </div>

      <button
        className="btn-primary"
        onClick={handleSearch}
        disabled={!coords || selected.size === 0 || searching}
        style={{ marginBottom: 16 }}
      >
        {searching ? "검색 중..." : "🔄 반경 내 데이터 검색"}
      </button>

      {/* 보고서 2.2 그림 위 본문 — 위 검색 결과(반경·측정망·실태조사)로 초안을 만든다 */}
      <ReportNarrativeCard
        caseId={caseInfo?.id}
        moduleNumber={2}
        category={SURROUNDING_STATUS_CATEGORY}
        title="보고서 본문 (그림 위 설명)"
        description="보고서 2.2의 <그림> 주변부지 토양오염 조사 지점 위에 들어가요. 비워 두면 내보낼 때 검색 결과로 자동 작성돼요."
        sourceOptions={SURROUNDING_SOURCE_OPTIONS}
        checkboxLine={surroundingCheckboxLine}
        getDefaultSources={async () => SURROUNDING_SOURCE_OPTIONS.map((o) => o.key)}
        // 검색 결과가 들어오면 그 결과대로(측정망 있으면 ☑, 실태조사 있으면 ☑) — 보고서 내보내기의 기본값과 같은 규칙
        liveDefaultSources={searched && !searching ? defaultSurroundingSources(networkResults, surveyResults) : undefined}
        buildDraft={async () =>
          buildSurroundingDraft({
            networkRows: networkResults,
            surveyRows: surveyResults,
            radius,
            selectedSubstances: Array.from(selected),
            regionGrade: caseInfo?.region_grade,
          })
        }
        draftButtonLabel="검색 결과로 초안 만들기"
        draftDisabledReason={!searched || searching ? "먼저 반경 내 데이터를 검색해 주세요" : null}
      />

      {searched && (
        <>
          <div style={{ display: "flex", gap: 4, borderBottom: "1px solid var(--color-border)", marginBottom: 12 }}>
            {["지도", `토양측정망 (${countSites(networkResults)}곳)`, `실태조사 (${countSites(surveyResults)}곳)`].map(
              (tabLabel, idx) => {
                const tabKey = ["지도", "토양측정망", "실태조사"][idx];
                return (
                  <button
                    key={tabKey}
                    data-view onClick={() => setActiveTab(tabKey)}
                    style={{
                      border: "none",
                      background: "transparent",
                      padding: "8px 12px",
                      fontSize: 15,
                      cursor: "pointer",
                      fontWeight: activeTab === tabKey ? 700 : 400,
                      borderBottom:
                        activeTab === tabKey
                          ? "2px solid var(--color-primary)"
                          : "2px solid transparent",
                      color: activeTab === tabKey ? "var(--color-primary)" : "var(--color-text)",
                    }}
                  >
                    {tabLabel}
                  </button>
                );
              }
            )}
          </div>

          {activeTab === "지도" && coords && (
            <>
              <div ref={mapWrapperRef}>
                <MapView center={coords} radiusKm={radius} points={results} />
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10, marginBottom: 16 }}>
                {/* 보고서 2.2 그림으로 들어가는 동작이라 [초안 만들기]와 같은 초록으로 테두리·글자만 맞춤 */}
                <button
                  className="btn-secondary"
                  onClick={handleCaptureMap}
                  disabled={capturing}
                  style={{ borderColor: "var(--color-complete-bg)", color: "var(--color-complete-bg)", fontWeight: 600 }}
                >
                  {capturing ? "캡처 중..." : "📸 지금 화면 캡처해서 저장"}
                </button>
              </div>
              {captureError && (
                <div style={{ color: "var(--color-badge-red-text)", fontSize: 14, marginBottom: 16 }}>
                  {captureError}
                </div>
              )}
              <ImageGallery
                key={galleryRefreshKey}
                caseId={caseInfo?.id}
                moduleNumber={2}
                category={SURROUNDING_MAP_CATEGORY}
                title="주변부지 조사 지점 그림 (보고서 2.2에 들어감)"
              />
            </>
          )}

          {activeTab === "토양측정망" && (
            <NetworkSummaryTable rows={networkResults} regionGrade={caseInfo?.region_grade} />
          )}

          {activeTab === "실태조사" && (
            <SurveySummaryTable rows={surveyResults} substances={Array.from(selected)} regionGrade={caseInfo?.region_grade} />
          )}
        </>
      )}
    </div>
  );
}

// [표2] 토양측정망 조사결과 형태: 전 물질(pH 포함 22개)을 표 하나 안에서 11개씩 위/아래 두 블록으로
// 나눠 표시 (샘플 보고서와 동일한 구조: 표는 1개, 물질 열 블록이 위 11개·아래 11개로 8줄 구성).
// 측정망은 선택 여부와 무관하게 전 물질을 항상 표시하고, 첫 열 외 물질 열은 모두 동일한 넓이로 맞춤.
function NetworkSummaryTable({ rows, regionGrade }) {
  const zone = parseRegionGrade(regionGrade);

  if (rows.length === 0) {
    return (
      <div className="card" style={{ textAlign: "center", color: "var(--color-text-muted)" }}>
        반경 안에 토양측정망 데이터가 없어요
      </div>
    );
  }

  const stats = {};
  NETWORK_SUBSTANCE_KEYS.forEach((key) => {
    const values = rows.map((r) => toNum(r[key])).filter((v) => v !== null);
    stats[key] = {
      max: values.length ? Math.max(...values) : null,
      avg: values.length ? values.reduce((a, b) => a + b, 0) / values.length : null,
    };
  });

  const keyBlocks = [NETWORK_SUBSTANCE_KEYS.slice(0, 11), NETWORK_SUBSTANCE_KEYS.slice(11)];
  const labelColWidth = 130;
  const substanceColWidth = `calc((100% - ${labelColWidth}px) / 11)`;

  return (
    <div className="card" style={{ overflowX: "auto" }}>
      <div style={{ fontSize: 14, color: "var(--color-text-muted)", marginBottom: 10 }}>
        {siteCountText(rows)} ·{" "}
        {zone ? (
          <>
            주변 지점 모두 <b>대상부지 지역등급({zone}지역)</b>의 기준을 적용해요.
            <br />
            우려기준 줄의 값도 {zone}지역 기준이에요. 지역등급은 사건 목록에서 바꿀 수 있어요.
          </>
        ) : (
          "우려기준 기준 지역: 미지정 (사건 목록에서 지역등급을 입력해주세요)"
        )}
      </div>
      <table
        style={{
          width: "100%",
          minWidth: 900,
          tableLayout: "fixed",
          borderCollapse: "collapse",
          fontSize: 15,
        }}
      >
        <colgroup>
          <col style={{ width: labelColWidth }} />
          {keyBlocks[0].map((key) => (
            <col key={key} style={{ width: substanceColWidth }} />
          ))}
        </colgroup>
        <tbody>
          {keyBlocks.map((keys, blockIndex) => (
            <Fragment key={blockIndex}>
              <tr style={{ background: "#f6f8f4" }}>
                <td style={{ textAlign: "left", padding: 8, border: CELL_BORDER, fontWeight: 600 }}>
                  측정항목
                </td>
                {keys.map((key) => (
                  <td
                    key={key}
                    style={{
                      textAlign: "center",
                      padding: 8,
                      border: CELL_BORDER,
                      fontWeight: 600,
                      wordBreak: "keep-all",
                    }}
                  >
                    {NETWORK_SUBSTANCE_LABEL[key]}
                  </td>
                ))}
              </tr>
              <tr>
                <td style={{ padding: 8, border: CELL_BORDER, fontWeight: 600 }}>
                  {zone ? `‘${zone}지역(우려기준)` : "우려기준"}
                </td>
                {keys.map((key) => (
                  <td key={key} style={{ padding: 8, border: CELL_BORDER, textAlign: "center" }}>
                    {zone && CONCERN_STANDARDS[key]?.[zone] !== undefined
                      ? formatNum(CONCERN_STANDARDS[key][zone])
                      : "-"}
                  </td>
                ))}
              </tr>
              <tr>
                <td style={{ padding: 8, border: CELL_BORDER, fontWeight: 600 }}>최고농도</td>
                {keys.map((key) => (
                  <td key={key} style={{ padding: 8, border: CELL_BORDER, textAlign: "center" }}>
                    {stats[key].max !== null ? formatNum(stats[key].max) : "-"}
                  </td>
                ))}
              </tr>
              <tr>
                <td style={{ padding: 8, border: CELL_BORDER, fontWeight: 600 }}>평균농도</td>
                {keys.map((key) => (
                  <td key={key} style={{ padding: 8, border: CELL_BORDER, textAlign: "center" }}>
                    {stats[key].avg !== null ? formatNum(stats[key].avg) : "-"}
                  </td>
                ))}
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
      <div style={{ fontSize: 13, color: "var(--color-text-muted)", marginTop: 8 }}>
        우려기준 근거: 「토양환경보전법 시행규칙」 제1조의5 및 별표3(토양오염우려기준)
      </div>
    </div>
  );
}

// [표3] 토양오염실태조사 결과 형태: 물질별로 최저/최고농도를 연도별 열로 피벗
function SurveySummaryTable({ rows, substances, regionGrade }) {
  const zone = parseRegionGrade(regionGrade);
  // 안건 지역등급의 우려기준을 넘는 값은 빨간 굵은 글씨로 (보고서 [표 3]과 같은 규칙)
  const valueStyle = (key, v) => {
    const std = zone ? CONCERN_STANDARDS[key]?.[zone] : undefined;
    return std !== undefined && v !== null && v > std ? { color: "#d00", fontWeight: 700 } : {};
  };
  const keys = ORDERED_SUBSTANCE_KEYS.filter((k) => substances.includes(k));

  if (keys.length === 0) {
    return (
      <div className="card" style={{ textAlign: "center", color: "var(--color-text-muted)" }}>
        측정항목을 선택해주세요
      </div>
    );
  }

  const years = Array.from(new Set(rows.map((r) => r.survey_year).filter((y) => y != null))).sort(
    (a, b) => Number(a) - Number(b)
  );

  if (years.length === 0) {
    return (
      <div className="card" style={{ textAlign: "center", color: "var(--color-text-muted)" }}>
        반경 안에 토양오염실태조사 데이터가 없어요
      </div>
    );
  }

  function statsFor(key, year) {
    const values = rows
      .filter((r) => r.survey_year === year)
      .map((r) => toNum(r[key]))
      .filter((v) => v !== null);
    return {
      min: values.length ? Math.min(...values) : null,
      max: values.length ? Math.max(...values) : null,
    };
  }

  return (
    <div className="card" style={{ overflowX: "auto" }}>
      <div style={{ fontSize: 14, color: "var(--color-text-muted)", marginBottom: 10 }}>
        {siteCountText(rows)} ·{" "}
        {zone ? (
          <>
            주변 지점 모두 <b>대상부지 지역등급({zone}지역)</b>의 기준을 적용해요(지점마다의 지역 구분은 쓰지 않아요).
            <br />
            우려기준을 넘은 값은 빨간 굵은 글씨예요. 대책기준까지 넘은 값은 보고서 [표 3] 아래 주석에 적혀요.
          </>
        ) : (
          "우려기준 기준 지역: 미지정 (사건 목록에서 지역등급을 입력해주세요)"
        )}
      </div>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 15 }}>
        <thead>
          <tr style={{ background: "#f6f8f4" }}>
            <th style={{ textAlign: "center", padding: 8, border: CELL_BORDER }} colSpan={2}>
              구분
            </th>
            {years.map((y) => (
              <th
                key={y}
                style={{ textAlign: "center", padding: 8, border: CELL_BORDER, whiteSpace: "nowrap" }}
              >
                ‘{String(y).slice(-2)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {keys.map((key) => {
            const yearStats = years.map((y) => statsFor(key, y));
            return (
              <Fragment key={key}>
                <tr>
                  <td
                    rowSpan={2}
                    style={{
                      padding: 8,
                      border: CELL_BORDER,
                      textAlign: "center",
                      fontWeight: 600,
                      verticalAlign: "middle",
                    }}
                  >
                    {SUBSTANCE_LABEL[key]}
                  </td>
                  <td style={{ padding: 8, border: CELL_BORDER, color: "var(--color-text-muted)" }}>
                    최저농도
                  </td>
                  {yearStats.map((s, i) => (
                    <td key={years[i]} style={{ padding: 8, border: CELL_BORDER, textAlign: "center", ...valueStyle(key, s.min) }}>
                      {s.min !== null ? formatNum(s.min) : "-"}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td style={{ padding: 8, border: CELL_BORDER, color: "var(--color-text-muted)" }}>
                    최고농도
                  </td>
                  {yearStats.map((s, i) => (
                    <td key={years[i]} style={{ padding: 8, border: CELL_BORDER, textAlign: "center", ...valueStyle(key, s.max) }}>
                      {s.max !== null ? formatNum(s.max) : "-"}
                    </td>
                  ))}
                </tr>
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
