import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireStaff } from "@/lib/staff-server";

const OUTCOMES = new Set(["given", "student_sick", "teacher_absent", "other"]);

// Registra o que aconteceu na aula. Regra da escola:
// - aula dada: sem reposição
// - aluno doente (sem atestado) ou professor faltou: reposição
// - outro motivo: fica para a Livia decidir (precisa de explicação)
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireStaff();
  if (session.error) return session.error;
  const { id } = await context.params;

  const body = await request.json().catch(() => null);
  const outcome = String(body?.outcome ?? "");
  const note = String(body?.outcomeNote ?? "").trim();

  if (!OUTCOMES.has(outcome)) return NextResponse.json({ error: "Escolha o que aconteceu na aula." }, { status: 400 });
  if (outcome === "other" && !note) {
    return NextResponse.json({ error: "Explique o motivo para a Livia decidir." }, { status: 400 });
  }

  const makeupRequired = outcome === "given" ? false : outcome === "other" ? null : true;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("class_sessions")
    .update({
      outcome,
      outcome_note: note || null,
      makeup_required: makeupRequired,
      needs_livia_decision: outcome === "other",
      recorded_at: new Date().toISOString(),
      recorded_by: session.user.id,
    })
    .eq("id", id)
    .select("*")
    .maybeSingle();
  if (error) return NextResponse.json({ error: "Não foi possível salvar o registro." }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Aula não encontrada." }, { status: 404 });

  return NextResponse.json({ session: data });
}
