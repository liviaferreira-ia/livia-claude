import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireStaff } from "@/lib/staff-server";

const DIARY_MAX = 4000; // igual ao limite do banco (migração 35)

type Ctx = { params: Promise<{ id: string }> };

// Diário da aula: resumo curto do professor sobre como foi a aula.
// Só em aula registrada como "aula dada". Texto vazio apaga o diário.
// Só a equipe lê (a rota do aluno não seleciona estas colunas).
export async function PUT(request: Request, context: Ctx) {
  const session = await requireStaff();
  if (session.error) return session.error;
  const { id } = await context.params;

  const body = await request.json().catch(() => null);
  const diary = String(body?.diary ?? "").trim();
  if (diary.length > DIARY_MAX) {
    return NextResponse.json({ error: `O diário pode ter até ${DIARY_MAX} caracteres.` }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("class_sessions")
    .update({
      diary: diary || null,
      diary_updated_at: diary ? new Date().toISOString() : null,
      diary_by: diary ? session.user.id : null,
    })
    .eq("id", id)
    .eq("outcome", "given")
    .is("cancelled_at", null)
    .select("*")
    .maybeSingle();
  if (error) return NextResponse.json({ error: "Não foi possível salvar o diário." }, { status: 500 });
  if (!data) return NextResponse.json({ error: "O diário só pode ser escrito em aula registrada como aula dada." }, { status: 409 });

  return NextResponse.json({ session: data });
}
