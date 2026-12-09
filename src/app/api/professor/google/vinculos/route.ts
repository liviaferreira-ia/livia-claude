import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireStaff } from "@/lib/staff-server";
import { ignoredKey } from "@/lib/google-calendar-sync";

// A escola confirma um título do Google Agenda que estava "aguardando confirmação":
// - é aula: guarda o vínculo título → aluno (cadastrado ou só o nome);
// - não é aula: guarda só o hash do título, para ignorar nas próximas vezes sem guardar o título.
export async function POST(request: Request) {
  const session = await requireStaff();
  if (session.error) return session.error;

  const body = await request.json().catch(() => null) as
    | { titleKey?: unknown; isClass?: unknown; studentId?: unknown; studentLabel?: unknown }
    | null;
  const titleKey = typeof body?.titleKey === "string" ? body.titleKey : "";
  if (!/^[a-z0-9 ]{1,200}$/.test(titleKey)) return NextResponse.json({ error: "Título inválido." }, { status: 400 });

  const admin = createAdminClient();
  const teacherId = session.user.id;

  if (body?.isClass !== true) {
    const { error } = await admin.from("google_calendar_students").upsert({
      teacher_id: teacherId,
      title_key: ignoredKey(titleKey),
      student_id: null,
      student_label: null,
      ignored: true,
      updated_at: new Date().toISOString(),
    });
    if (error) return NextResponse.json({ error: "Não foi possível salvar." }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  let studentId: string | null = null;
  let studentLabel: string | null = null;
  if (typeof body.studentId === "string" && body.studentId) {
    const { data } = await admin.from("profiles").select("id").eq("id", body.studentId).eq("role", "student").maybeSingle();
    if (!data) return NextResponse.json({ error: "Aluno não encontrado." }, { status: 400 });
    studentId = data.id as string;
  } else {
    studentLabel = typeof body.studentLabel === "string" ? body.studentLabel.trim().slice(0, 80) : "";
    if (!studentLabel) return NextResponse.json({ error: "Escolha o aluno ou escreva o nome." }, { status: 400 });
  }

  const { error } = await admin.from("google_calendar_students").upsert({
    teacher_id: teacherId,
    title_key: titleKey,
    student_id: studentId,
    student_label: studentLabel,
    ignored: false,
    updated_at: new Date().toISOString(),
  });
  if (error) return NextResponse.json({ error: "Não foi possível salvar." }, { status: 500 });
  return NextResponse.json({ ok: true });
}
