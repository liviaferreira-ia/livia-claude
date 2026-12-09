import "server-only";

import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { CALENDAR_SCOPE, GoogleError, accessTokenFor, listCalendarEvents } from "@/lib/google-meet-server";

// Traz as aulas do Google Agenda do professor para a agenda da plataforma e mantém igual:
// - aula = evento com horário e link do Meet (natação, aniversário etc. ficam de fora);
// - o Google manda no horário, na duração e no link; a plataforma manda no registro da aula;
// - aula já registrada ou cancelada na plataforma não é mexida;
// - aula que sumiu do Google (e ainda não foi registrada) é cancelada, sem apagar.
// O aluno vem do vínculo salvo pela escola (google_calendar_students) ou do e-mail do convidado.
// Sem cadastro, a aula entra só com o nome tirado do título ("Livia/Duda" → "Duda").
//
// Só entra sozinho o evento que a escola já confirmou como aula (título com vínculo), o que tem
// um aluno cadastrado como convidado, ou o que já tinha sido trazido antes. Título novo fica
// "aguardando confirmação": aparece na tela para a escola marcar "é aula" ou "não é aula" e
// nada dele é guardado até lá. "Não é aula" guarda só um resumo (hash) do título, não o título.

const DAYS_AHEAD = 90;
const BRT_OFFSET_MS = 3 * 36e5; // Brasil sem horário de verão desde 2019

export const titleKey = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

/** Chave guardada para "não é aula": hash do título normalizado, para não guardar o título. */
export const ignoredKey = (key: string) => "sha256:" + createHash("sha256").update(key).digest("hex");

/** "Livia/ Messias" → "Messias"; "livia/regina" → "Regina"; "Enzo " → "Enzo". */
export function labelFromTitle(summary: string) {
  const last = summary.split("/").map((p) => p.trim()).filter(Boolean).pop() ?? summary.trim();
  return last.replace(/(^|\s)\p{Ll}/gu, (c) => c.toUpperCase()) || "Aluno";
}

/** Meia-noite de hoje no horário de Brasília, em ISO (UTC). */
function startOfTodayBrt() {
  const brt = new Date(Date.now() - BRT_OFFSET_MS);
  return new Date(Date.UTC(brt.getUTCFullYear(), brt.getUTCMonth(), brt.getUTCDate()) + BRT_OFFSET_MS);
}

type Row = {
  id: string;
  google_event_id: string;
  starts_at: string;
  ends_at: string | null;
  meet_url: string;
  student_id: string | null;
  student_label: string | null;
  recorded_at: string | null;
  cancelled_at: string | null;
};

export type SyncResult = {
  from: string;
  to: string;
  classes: number;
  created: number;
  updated: number;
  cancelled: number;
  withoutAccount: string[];
  /** Eventos com Meet de títulos ainda não confirmados: não foram trazidos nem guardados. */
  pending: { titleKey: string; title: string; suggestedLabel: string; count: number; nextStart: string }[];
};

const sameInstant = (a: string | null, b: string | null) => (a && b ? Date.parse(a) === Date.parse(b) : a === b);

export async function syncTeacherCalendar(teacherId: string, actorId: string): Promise<SyncResult> {
  const admin = createAdminClient();
  const { data: connection } = await admin
    .from("teacher_google_connections")
    .select("refresh_token, scope")
    .eq("teacher_id", teacherId)
    .maybeSingle();
  if (!connection) throw new GoogleError("Conecte o Google primeiro.", "conexao");
  if (!String(connection.scope).includes(CALENDAR_SCOPE)) {
    throw new GoogleError("A conexão atual não inclui a agenda. Clique em Desconectar e depois em Conectar Google Meet de novo, marcando a permissão do Google Agenda.", "permissao");
  }

  const fromDate = startOfTodayBrt();
  const from = fromDate.toISOString();
  const to = new Date(fromDate.getTime() + DAYS_AHEAD * 864e5).toISOString();

  const token = await accessTokenFor(connection.refresh_token, teacherId);
  const classes = (await listCalendarEvents(token, from, to, 2000)).filter((e) => e.meetUrl);

  // Vínculos salvos pela escola e e-mails dos alunos (para reconhecer o convidado do evento).
  const { data: links } = await admin
    .from("google_calendar_students")
    .select("title_key, student_id, student_label, ignored")
    .eq("teacher_id", teacherId);
  const linkOf = new Map((links ?? []).map((l) => [l.title_key as string, l]));

  const { data: studentProfiles } = await admin.from("profiles").select("id").eq("role", "student");
  const studentIds = new Set((studentProfiles ?? []).map((p) => p.id as string));
  const studentByEmail = new Map<string, string>();
  for (let page = 1; page <= 10; page++) {
    const { data } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    for (const u of data?.users ?? []) if (u.email && studentIds.has(u.id)) studentByEmail.set(u.email.toLowerCase(), u.id);
    if ((data?.users ?? []).length < 1000) break;
  }

  // O que já foi trazido antes (inclusive cancelado/registrado, para não trazer de novo).
  const existing = new Map<string, Row>();
  const eventIds = classes.map((e) => e.id);
  for (let i = 0; i < eventIds.length; i += 100) {
    const { data, error } = await admin
      .from("class_sessions")
      .select("id, google_event_id, starts_at, ends_at, meet_url, student_id, student_label, recorded_at, cancelled_at")
      .eq("teacher_id", teacherId)
      .in("google_event_id", eventIds.slice(i, i + 100));
    if (error) throw new GoogleError("Não foi possível ler as aulas já trazidas.", "banco");
    for (const r of (data ?? []) as Row[]) existing.set(r.google_event_id, r);
  }

  const inserts: Record<string, unknown>[] = [];
  const updates: { id: string; values: Record<string, unknown> }[] = [];
  const keep = new Set<string>();
  const withoutAccount = new Set<string>();
  const pending = new Map<string, SyncResult["pending"][number]>();
  const grandfathered = new Map<string, { student_id: string | null; student_label: string | null }>();

  for (const e of classes) {
    const key = titleKey(e.summary);
    if (linkOf.get(ignoredKey(key))?.ignored || linkOf.get(key)?.ignored) continue;
    const link = linkOf.get(key);

    const guestMatches = [...new Set(e.attendees.filter((a) => !a.self && !a.organizer).map((a) => studentByEmail.get(a.email)).filter(Boolean))] as string[];
    const previous = existing.get(e.id);
    if (!link && guestMatches.length !== 1 && !previous) {
      const item = pending.get(key);
      if (item) {
        item.count++;
        if (e.start < item.nextStart) item.nextStart = e.start;
      } else {
        pending.set(key, { titleKey: key, title: e.summary, suggestedLabel: labelFromTitle(e.summary), count: 1, nextStart: e.start });
      }
      continue;
    }
    // Trazido antes desta regra só pelo nome no título: vale como confirmado pela escola (guarda
    // o vínculo do título). Quem veio pelo e-mail do convidado não ganha vínculo: o mesmo título
    // pode servir a alunos diferentes, e o vínculo passaria na frente do e-mail.
    if (!link && previous && !previous.student_id && previous.student_label && !grandfathered.has(key)) {
      grandfathered.set(key, { student_id: null, student_label: previous.student_label });
    }
    const studentId = (link?.student_id as string | null) ?? (guestMatches.length === 1 ? guestMatches[0] : null);
    const studentLabel = studentId ? null : ((link?.student_label as string | null) || labelFromTitle(e.summary));
    if (!studentId && studentLabel) withoutAccount.add(studentLabel);

    const wanted = { starts_at: e.start, ends_at: e.end, meet_url: e.meetUrl as string, student_id: studentId, student_label: studentLabel };
    keep.add(e.id);

    const row = existing.get(e.id);
    if (!row) {
      inserts.push({ teacher_id: teacherId, google_event_id: e.id, ...wanted });
      continue;
    }
    if (row.recorded_at || row.cancelled_at) continue;
    const changed =
      !sameInstant(row.starts_at, wanted.starts_at) ||
      !sameInstant(row.ends_at, wanted.ends_at) ||
      row.meet_url !== wanted.meet_url ||
      row.student_id !== wanted.student_id ||
      row.student_label !== wanted.student_label;
    if (changed) updates.push({ id: row.id, values: wanted });
  }

  if (grandfathered.size) {
    const rows = [...grandfathered].map(([title_key, v]) => ({ teacher_id: teacherId, title_key, ...v, ignored: false }));
    const { error } = await admin.from("google_calendar_students").upsert(rows, { onConflict: "teacher_id,title_key", ignoreDuplicates: true });
    if (error) throw new GoogleError("Não foi possível guardar os títulos já confirmados.", "banco");
  }
  if (inserts.length) {
    const { error } = await admin.from("class_sessions").insert(inserts);
    if (error) throw new GoogleError("Não foi possível gravar as aulas novas.", "banco");
  }
  for (const u of updates) {
    const { error } = await admin.from("class_sessions").update(u.values).eq("id", u.id).is("recorded_at", null).is("cancelled_at", null);
    if (error) throw new GoogleError("Não foi possível atualizar uma aula.", "banco");
  }

  // Aulas trazidas do Google, dentro do período, que não estão mais lá: cancela (sem apagar).
  const { data: inWindow, error: windowError } = await admin
    .from("class_sessions")
    .select("id, google_event_id")
    .eq("teacher_id", teacherId)
    .not("google_event_id", "is", null)
    .is("recorded_at", null)
    .is("cancelled_at", null)
    .gte("starts_at", from)
    .lt("starts_at", to);
  if (windowError) throw new GoogleError("Não foi possível conferir as aulas removidas.", "banco");
  const gone = (inWindow ?? []).filter((r) => !keep.has(r.google_event_id as string)).map((r) => r.id as string);
  if (gone.length) {
    const { error } = await admin
      .from("class_sessions")
      .update({ cancelled_at: new Date().toISOString(), cancelled_by: actorId, cancel_reason: "Removida do Google Agenda" })
      .in("id", gone)
      .is("recorded_at", null)
      .is("cancelled_at", null);
    if (error) throw new GoogleError("Não foi possível cancelar as aulas removidas do Google.", "banco");
  }

  return {
    from,
    to,
    classes: keep.size,
    created: inserts.length,
    updated: updates.length,
    cancelled: gone.length,
    withoutAccount: [...withoutAccount].sort((a, b) => a.localeCompare(b, "pt-BR")),
    pending: [...pending.values()].sort((a, b) => a.nextStart.localeCompare(b.nextStart)),
  };
}
