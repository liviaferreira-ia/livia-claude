import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireStaff } from "@/lib/staff-server";
import { CALENDAR_SCOPE, GoogleError, accessTokenFor, listCalendarEvents, meetingCodeFrom } from "@/lib/google-meet-server";

type Student = { id: string; name: string; email: string };
type Match = { studentId: string; studentName: string; by: string } | { ambiguous: string[] } | null;

const norm = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

/** Reconhece o aluno do evento: e-mail do convidado > nome completo > nome e sobrenome > primeiro nome único. */
function matchStudent(summary: string, attendeeEmails: string[], students: Student[]): Match {
  const byEmail = students.filter((s) => s.email && attendeeEmails.includes(s.email));
  if (byEmail.length === 1) return { studentId: byEmail[0].id, studentName: byEmail[0].name, by: "e-mail do convidado" };

  const words = new Set(norm(summary).split(" "));
  const title = ` ${norm(summary)} `;
  const named = students.filter((s) => norm(s.name).length > 0);

  const full = named.filter((s) => norm(s.name).includes(" ") && title.includes(` ${norm(s.name)} `));
  if (full.length === 1) return { studentId: full[0].id, studentName: full[0].name, by: "nome completo no título" };
  if (full.length > 1) return { ambiguous: full.map((s) => s.name) };

  const firstLast = named.filter((s) => {
    const parts = norm(s.name).split(" ");
    return parts.length > 1 && words.has(parts[0]) && words.has(parts[parts.length - 1]);
  });
  if (firstLast.length === 1) return { studentId: firstLast[0].id, studentName: firstLast[0].name, by: "nome e sobrenome no título" };
  if (firstLast.length > 1) return { ambiguous: firstLast.map((s) => s.name) };

  const first = named.filter((s) => words.has(norm(s.name).split(" ")[0]));
  if (first.length === 1) {
    const sameFirst = named.filter((s) => norm(s.name).split(" ")[0] === norm(first[0].name).split(" ")[0]);
    if (sameFirst.length === 1) return { studentId: first[0].id, studentName: first[0].name, by: "primeiro nome no título" };
  }
  if (first.length > 1) return { ambiguous: first.map((s) => s.name) };
  return null;
}

// Prévia (só leitura): eventos do Google Agenda do professor logado e o aluno reconhecido em cada um.
export async function GET(request: Request) {
  const session = await requireStaff();
  if (session.error) return session.error;

  const url = new URL(request.url);
  const from = url.searchParams.get("de") ?? new Date(Date.now() - 7 * 864e5).toISOString();
  const to = url.searchParams.get("ate") ?? new Date(Date.now() + 28 * 864e5).toISOString();
  if (Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) {
    return NextResponse.json({ ok: false, stage: "periodo", message: "Período inválido." }, { status: 400 });
  }

  const admin = createAdminClient();
  const [connection, room] = await Promise.all([
    admin.from("teacher_google_connections").select("refresh_token, scope").eq("teacher_id", session.user.id).maybeSingle(),
    admin.from("teacher_meet_rooms").select("meet_url").eq("teacher_id", session.user.id).maybeSingle(),
  ]);
  if (!connection.data) return NextResponse.json({ ok: false, stage: "conexao", message: "Conecte o Google primeiro." });
  if (!String(connection.data.scope).includes(CALENDAR_SCOPE)) {
    return NextResponse.json({ ok: false, stage: "permissao", message: "A conexão atual não inclui a agenda. Clique em Desconectar e depois em Conectar Google Meet de novo, marcando a permissão do Google Agenda." });
  }
  const roomCode = room.data?.meet_url ? meetingCodeFrom(room.data.meet_url) : null;

  try {
    const token = await accessTokenFor(connection.data.refresh_token);
    const events = await listCalendarEvents(token, new Date(from).toISOString(), new Date(to).toISOString());

    // Alunos: nome (student_activity) e e-mail (Auth).
    const { data: studentProfiles } = await admin.from("profiles").select("id").eq("role", "student");
    const ids = new Set((studentProfiles ?? []).map((p) => p.id as string));
    const { data: activity } = await admin.from("student_activity").select("user_id, student_name");
    const nameOf = Object.fromEntries((activity ?? []).map((a) => [a.user_id, a.student_name ?? ""]));
    const emailOf: Record<string, string> = {};
    for (let page = 1; page <= 10; page++) {
      const { data } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      for (const u of data?.users ?? []) if (ids.has(u.id)) emailOf[u.id] = (u.email ?? "").toLowerCase();
      if ((data?.users ?? []).length < 1000) break;
    }
    const students: Student[] = [...ids].map((id) => ({ id, name: nameOf[id] ?? "", email: emailOf[id] ?? "" }));

    const { data: imported } = await admin
      .from("class_sessions")
      .select("google_event_id")
      .eq("teacher_id", session.user.id)
      .in("google_event_id", events.length ? events.map((e) => e.id) : ["-"]);
    const importedIds = new Set((imported ?? []).map((r) => r.google_event_id as string));

    const rows = events.map((e) => {
      const guests = e.attendees.filter((a) => !a.self && !a.organizer);
      const eventCode = e.meetUrl ? meetingCodeFrom(e.meetUrl) : null;
      return {
        eventId: e.id,
        summary: e.summary,
        start: e.start,
        end: e.end,
        minutes: Math.round((Date.parse(e.end) - Date.parse(e.start)) / 60000),
        recurring: e.recurring,
        guests: guests.length,
        meet: !eventCode ? "sem link" : eventCode === roomCode ? "sala fixa" : "outro link do Meet",
        match: matchStudent(e.summary, guests.map((g) => g.email), students),
        alreadyImported: importedIds.has(e.id),
      };
    });

    return NextResponse.json({ ok: true, from, to, total: rows.length, events: rows });
  } catch (err) {
    if (err instanceof GoogleError) return NextResponse.json({ ok: false, stage: err.stage, status: err.status ?? null, message: err.message });
    return NextResponse.json({ ok: false, stage: "desconhecido", message: "Erro inesperado ao consultar o Google." }, { status: 500 });
  }
}
