import { createClient } from "@supabase/supabase-js";

// Vercel cron(매일)과 GitHub Actions(하루 두 번)가 호출 — Supabase 무료 프로젝트가 오래 안 쓰여 일시정지되지 않게 DB에 작은 조회를 보낸다.
// 로그인 없이 열려 있으므로 데이터는 돌려주지 않고 성공 여부만 알린다.
// 2026-11-23: 프로젝트가 일시정지돼 주소가 사라졌는데도 ok:true 가 나온 적이 있어, 실제로 행 목록을 받아 왔는지까지 확인하게 함.
// 2026-12-07: 그래도 또 일시정지됨. 꺼져 있을 때도 ok:true 가 나왔음 → Next.js가 DB 조회 응답을 캐시해 두고
//   DB에 실제로 가지 않았던 것으로 보임(그래서 Supabase 쪽에서는 '활동 없음'으로 보고 정지).
//   → 이 경로의 모든 fetch를 캐시 없이(no-store) 보내고, 행이 1개 이상 와야만 ok.
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { persistSession: false },
  global: { fetch: (url, opts) => fetch(url, { ...opts, cache: "no-store" }) },
});

export async function GET() {
  const started = Date.now();
  try {
    const { data, error } = await db.from("cases").select("id").limit(1);
    if (error || !Array.isArray(data) || data.length === 0) {
      console.error("[keep-alive] DB 조회 실패:", error?.message || "행을 하나도 받지 못함");
      return Response.json({ ok: false }, { status: 500, headers: { "Cache-Control": "no-store" } });
    }
    return Response.json(
      { ok: true, at: new Date().toISOString(), ms: Date.now() - started },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (e) {
    console.error("[keep-alive] DB 연결 실패:", e?.message);
    return Response.json({ ok: false }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
