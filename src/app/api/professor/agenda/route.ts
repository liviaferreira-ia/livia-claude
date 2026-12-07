import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireStaff } from "@/lib/staff-server";
import { chosenName } from "@/lib/display-name";

const MEET_PREFIX = "https://meet.google.com/";

// Lista as aulas agendadas num intervalo (padrão: 14 dias atrás até 30 dias à frente).
export async function GET(request: Request) {
  const session = await requireStaff();
  if (session.error) return session.error;

  const url = new URL(request.url);
  const from = url.searchParams.get("from") ?? new Date(Date.now() - 14 * 864e5).toISOString();
  const to = url.searchParams.get("to") ?? new Date(Date.now() + 30 * 864e5).toISOString();
  if (Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) {
    return NextResponse.json({ error: "Período inválido." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: sessions, error } = await admin
    .from("class_sessions")
    .select("*")
    .is("cancelled_at", null)
    .gte("starts_at", from)
    .lte("starts_at", to)
    .order("starts_at", { ascending: true });
  if (error) return NextResponse.json({ error: "Não foi possível carregar a agenda." }, { status: 500 });

  // Equipe atual (professores e administradores), a sala fixa do Meet de cada um
  // e se quem está logado já conectou o Google (para o relatório de presença).
  const [staff, rooms, google] = await Promise.all([
    admin.from("profiles").select("id").in("role", ["teacher", "admin"]),
    admin.from("teacher_meet_rooms").select("teacher_id, meet_url"),
    admin.from("teacher_google_connections").select("google_email, connected_at").eq("teacher_id", session.user.id).maybeSingle(),
  ]);
  if (staff.error || rooms.error) return NextResponse.json({ error: "Não foi possível carregar a equipe." }, { status: 500 });
  const staffIds = (staff.data ?? []).map((p) => p.id as string);

  // Aula trazida do Google pode não ter aluno cadastrado (só student_label).
  const studentIds = [...new Set((sessions ?? []).map((s) => s.student_id as string | null).filter((id): id is string => Boolean(id)))];
  const teacherIds = [...new Set([...staffIds, ...(sessions ?? []).map((s) => s.teacher_id)])];

  const [students, teachers] = await Promise.all([
    studentIds.length
      ? admin.from("student_activity").select("user_id, student_name").in("user_id", studentIds)
      : Promise.resolve({ data: [], error: null }),
    Promise.all(teacherIds.map((id) => admin.auth.admin.getUserById(id))),
  ]);

  const studentNames = Object.fromEntries((students.data ?? []).map((s) => [s.user_id, s.student_name ?? ""]));
  const teacherNames: Record<string, string> = Object.fromEntries(
    teacherIds.map((id, i) => {
      const user = teachers[i]?.data.user;
      // Mesmo nome do resto da plataforma (display_name primeiro; o login Google sobrescreve "name").
      return [id, chosenName(user?.user_metadata) || user?.email || "Professor(a)"];
    }),
  );
  const roomOf = Object.fromEntries((rooms.data ?? []).map((r) => [r.teacher_id, r.meet_url]));
  const team = staffIds
    .map((id) => ({ id, name: teacherNames[id], meetUrl: (roomOf[id] as string | undefined) ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  const myGoogle = google.data ? { email: google.data.google_email as string | null, connectedAt: google.data.connected_at as string } : null;

  return NextResponse.json({ sessions: sessions ?? [], studentNames, teacherNames, team, me: session.user.id, myGoogle });
}

// Agenda uma aula. O link do Meet vem da sala fixa do professor (teacher_meet_rooms).
// Reposição: envie makeupOf com o id da aula que gerou a reposição. O aluno vem da aula original
// (pode ser aluno sem cadastro, só com nome) e, se o professor for o mesmo, o link também.
export async function POST(request: Request) {
  const session = await requireStaff();
  if (session.error) return session.error;

  const body = await request.json().catch(() => null);
  const teacherId = String(body?.teacherId || session.user.id);
  const startsAt = String(body?.startsAt ?? "");
  const makeupOf = body?.makeupOf ? String(body.makeupOf) : null;
  let studentId: string | null = String(body?.studentId ?? "") || null;
  let studentLabel: string | null = null;

  if (Number.isNaN(Date.parse(startsAt))) return NextResponse.json({ error: "Data e hora inválidas." }, { status: 400 });

  const admin = createAdminClient();

  let originalMeetUrl: string | null = null;
  if (makeupOf) {
    const { data: original } = await admin
      .from("class_sessions")
      .select("id, teacher_id, student_id, student_label, meet_url, makeup_required")
      .eq("id", makeupOf)
      .maybeSingle();
    if (!original || original.makeup_required !== true) {
      return NextResponse.json({ error: "Esta aula não gera reposição." }, { status: 400 });
    }
    studentId = (original.student_id as string | null) ?? null;
    studentLabel = studentId ? null : ((original.student_label as string | null) ?? null);
    if (original.teacher_id === teacherId) originalMeetUrl = original.meet_url as string;
  }
  if (!studentId && !studentLabel) return NextResponse.json({ error: "Escolha o aluno." }, { status: 400 });

  const [student, teacher, room] = await Promise.all([
    studentId ? admin.from("profiles").select("role").eq("id", studentId).maybeSingle() : Promise.resolve({ data: { role: "student" } }),
    admin.from("profiles").select("role").eq("id", teacherId).maybeSingle(),
    admin.from("teacher_meet_rooms").select("meet_url").eq("teacher_id", teacherId).maybeSingle(),
  ]);
  if (student.data?.role !== "student") return NextResponse.json({ error: "Aluno não encontrado." }, { status: 404 });
  if (teacher.data?.role !== "teacher" && teacher.data?.role !== "admin") {
    return NextResponse.json({ error: "Professor(a) não encontrado(a)." }, { status: 404 });
  }
  const meetUrl = originalMeetUrl ?? (room.data?.meet_url as string | undefined);
  if (!meetUrl || !meetUrl.startsWith(MEET_PREFIX)) {
    return NextResponse.json({ error: "Este professor ainda não cadastrou a sala do Meet." }, { status: 400 });
  }

  const { data, error } = await admin
    .from("class_sessions")
    .insert({ teacher_id: teacherId, student_id: studentId, student_label: studentLabel, starts_at: new Date(startsAt).toISOString(), meet_url: meetUrl, makeup_of: makeupOf })
    .select("*")
    .single();
  if (error || !data) return NextResponse.json({ error: "Não foi possível agendar a aula." }, { status: 500 });

  return NextResponse.json({ session: data }, { status: 201 });
}
