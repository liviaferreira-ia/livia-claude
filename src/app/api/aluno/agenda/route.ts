import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Aulas ao vivo do próprio aluno. O aluno só vê; quem agenda é a escola.
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Você precisa estar logado." }, { status: 401 });

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "student") return NextResponse.json({ error: "Área do aluno." }, { status: 403 });

  const url = new URL(request.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (!from || !to || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) {
    return NextResponse.json({ error: "Período inválido." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("class_sessions")
    .select("id, starts_at, meet_url, outcome, makeup_of, makeup_required, recorded_at")
    .eq("student_id", user.id)
    .is("cancelled_at", null)
    .gte("starts_at", from)
    .lte("starts_at", to)
    .order("starts_at", { ascending: true });
  if (error) return NextResponse.json({ error: "Não foi possível carregar suas aulas." }, { status: 500 });

  return NextResponse.json({ sessions: data ?? [] });
}
