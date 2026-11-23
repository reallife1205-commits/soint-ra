import { supabase } from "@/lib/supabaseClient";

// Vercel cron(매일)과 GitHub Actions(매일)가 호출 — Supabase 무료 프로젝트가 오래 안 쓰여 일시정지되지 않게 DB에 작은 조회를 보낸다.
// 로그인 없이 열려 있으므로 데이터는 돌려주지 않고 성공 여부만 알린다.
// 2026-11-23: 프로젝트가 일시정지돼 주소가 사라졌는데도 ok:true 가 나온 적이 있어, 실제로 행 목록을 받아 왔는지까지 확인한다.
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { data, error } = await supabase.from("cases").select("id").limit(1);
    if (error || !Array.isArray(data)) {
      console.error("[keep-alive] DB 조회 실패:", error?.message || "응답에 행 목록이 없음");
      return Response.json({ ok: false }, { status: 500 });
    }
    return Response.json({ ok: true, at: new Date().toISOString() });
  } catch (e) {
    console.error("[keep-alive] DB 연결 실패:", e?.message);
    return Response.json({ ok: false }, { status: 500 });
  }
}
