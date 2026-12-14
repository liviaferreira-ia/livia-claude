import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireStaff } from "@/lib/staff-server";

const OUTCOMES = new Set(["given", "student_sick", "teacher_absent", "other"]);

type Ctx = { params: Promise<{ id: string }> };

// Registra o que aconteceu na aula. Regra da escola:
// - aula dada: sem reposição
// - aluno doente (sem atestado) ou professor faltou: reposição
// - outro motivo: fica para a Livia decidir (precisa de explicação)
export async function PATCH(request: Request, context: Ctx) {
  const session = await requireStaff();
  if (session.error) return session.error;
  const { id } = await context.params;

  const body = await request.json().catch(() => null);
  const outcome = String(body?.outcome ?? "");
  const note = String(body?.outcomeNote ?? "").trim();
  // Diário da aula (opcional): só vale para aula dada.
  const diary = outcome === "given" ? String(body?.diary ?? "").trim() : "";

  if (diary.length > 4000) return NextResponse.json({ error: "O diário pode ter até 4000 caracteres." }, { status: 400 });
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
      diary: diary || null,
      diary_updated_at: diary ? new Date().toISOString() : null,
      diary_by: diary ? session.user.id : null,
    })
    .eq("id", id)
    .is("cancelled_at", null)
    .select("*")
    .maybeSingle();
  if (error) return NextResponse.json({ error: "Não foi possível salvar o registro." }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Aula não encontrada ou cancelada." }, { status: 404 });

  return NextResponse.json({ session: data });
}

// Edita uma aula ainda não registrada: data/horário, aluno e professor.
// Trocar o professor troca também o link (sala fixa do Meet do novo professor).
export async function PUT(request: Request, context: Ctx) {
  const session = await requireStaff();
  if (session.error) return session.error;
  const { id } = await context.params;

  const body = await request.json().catch(() => null);
  const startsAt = String(body?.startsAt ?? "");
  const studentId = String(body?.studentId ?? "");
  const teacherId = String(body?.teacherId ?? "");

  if (Number.isNaN(Date.parse(startsAt))) return NextResponse.json({ error: "Data e hora inválidas." }, { status: 400 });
  if (!studentId) return NextResponse.json({ error: "Escolha o aluno." }, { status: 400 });
  if (!teacherId) return NextResponse.json({ error: "Escolha o professor." }, { status: 400 });

  const admin = createAdminClient();
  const [current, student, teacher, room] = await Promise.all([
    admin.from("class_sessions").select("id, recorded_at, cancelled_at, google_event_id").eq("id", id).maybeSingle(),
    admin.from("profiles").select("role").eq("id", studentId).maybeSingle(),
    admin.from("profiles").select("role").eq("id", teacherId).maybeSingle(),
    admin.from("teacher_meet_rooms").select("meet_url").eq("teacher_id", teacherId).maybeSingle(),
  ]);
  if (!current.data) return NextResponse.json({ error: "Aula não encontrada." }, { status: 404 });
  if (current.data.cancelled_at) return NextResponse.json({ error: "Esta aula foi cancelada." }, { status: 409 });
  if (current.data.recorded_at) return NextResponse.json({ error: "Aula já registrada não pode ser editada." }, { status: 409 });
  // O Google Agenda manda no horário dessas aulas: mudar aqui seria desfeito na próxima sincronia.
  if (current.data.google_event_id) {
    return NextResponse.json({ error: "Esta aula vem do Google Agenda. Mude o horário lá e depois clique em Trazer aulas do Google Agenda." }, { status: 409 });
  }
  if (student.data?.role !== "student") return NextResponse.json({ error: "Aluno não encontrado." }, { status: 404 });
  if (teacher.data?.role !== "teacher" && teacher.data?.role !== "admin") {
    return NextResponse.json({ error: "Professor(a) não encontrado(a)." }, { status: 404 });
  }
  const meetUrl = room.data?.meet_url as string | undefined;
  if (!meetUrl) return NextResponse.json({ error: "Este professor ainda não cadastrou a sala do Meet." }, { status: 400 });

  const { data, error } = await admin
    .from("class_sessions")
    .update({ starts_at: new Date(startsAt).toISOString(), student_id: studentId, teacher_id: teacherId, meet_url: meetUrl })
    .eq("id", id)
    .is("recorded_at", null)
    .is("cancelled_at", null)
    .select("*")
    .maybeSingle();
  if (error) return NextResponse.json({ error: "Não foi possível salvar a alteração." }, { status: 500 });
  if (!data) return NextResponse.json({ error: "A aula mudou enquanto você editava. Recarregue a página." }, { status: 409 });

  return NextResponse.json({ session: data });
}

// Cancela uma aula ainda não registrada. Não apaga: guarda quem cancelou, quando e o motivo.
export async function DELETE(request: Request, context: Ctx) {
  const session = await requireStaff();
  if (session.error) return session.error;
  const { id } = await context.params;

  const body = await request.json().catch(() => null);
  const reason = String(body?.reason ?? "").trim();

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("class_sessions")
    .update({ cancelled_at: new Date().toISOString(), cancelled_by: session.user.id, cancel_reason: reason || null })
    .eq("id", id)
    .is("recorded_at", null)
    .is("cancelled_at", null)
    .select("id")
    .maybeSingle();
  if (error) return NextResponse.json({ error: "Não foi possível cancelar a aula." }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Aula não encontrada, já registrada ou já cancelada." }, { status: 409 });

  return NextResponse.json({ cancelled: data.id });
}
