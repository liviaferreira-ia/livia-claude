"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { listStudentActivity, type StudentActivity } from "@/lib/activity";
import { useProfile } from "@/lib/profile";

type ClassSession = {
  id: string;
  teacher_id: string;
  student_id: string;
  starts_at: string;
  meet_url: string;
  makeup_of: string | null;
  outcome: "given" | "student_sick" | "teacher_absent" | "other" | null;
  outcome_note: string | null;
  makeup_required: boolean | null;
  needs_livia_decision: boolean;
  recorded_at: string | null;
};

type AgendaData = { sessions: ClassSession[]; studentNames: Record<string, string>; teacherNames: Record<string, string> };

const OUTCOME_TEXT: Record<NonNullable<ClassSession["outcome"]>, string> = {
  given: "Aula dada",
  student_sick: "Aluno doente (reposição)",
  teacher_absent: "Professor(a) faltou (reposição)",
  other: "Outro motivo (Livia decide)",
};

function when(value: string) {
  return new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

// Valor para <input type="datetime-local"> no fuso do navegador (horário de Brasília para a equipe).
function localInputValue(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function AgendaPage() {
  const { ready, isTeacher } = useProfile();
  const [data, setData] = useState<AgendaData | null>(null);
  const [students, setStudents] = useState<StudentActivity[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // formulário de nova aula (ou reposição, quando makeupOf está preenchido)
  const [studentId, setStudentId] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [now, setNow] = useState(0);
  const [meetUrl, setMeetUrl] = useState("");
  const [makeupOf, setMakeupOf] = useState<ClassSession | null>(null);

  // registro de aula em andamento
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<ClassSession["outcome"]>(null);
  const [outcomeNote, setOutcomeNote] = useState("");

  async function refresh() {
    setNow(Date.now());
    const res = await fetch("/api/professor/agenda");
    const body = await res.json();
    if (!res.ok) return setError(body.error ?? "Erro ao carregar a agenda.");
    setError("");
    setData(body);
  }

  useEffect(() => {
    if (!ready || !isTeacher) return;
    const timer = window.setTimeout(() => {
      setStartsAt(localInputValue(new Date(Date.now() + 36e5)));
      void refresh();
      void listStudentActivity().then(({ data: rows }) => setStudents(rows));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [ready, isTeacher]);

  const { upcoming, pending, liviaQueue } = useMemo(() => {
    const sessions = data?.sessions ?? [];
    return {
      upcoming: sessions.filter((s) => Date.parse(s.starts_at) >= now - 3 * 36e5 && !s.recorded_at),
      pending: sessions.filter((s) => Date.parse(s.starts_at) < now - 3 * 36e5 && !s.recorded_at),
      liviaQueue: sessions.filter((s) => s.needs_livia_decision),
    };
  }, [data, now]);

  async function schedule(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const res = await fetch("/api/professor/agenda", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        studentId: makeupOf?.student_id ?? studentId,
        startsAt: new Date(startsAt).toISOString(),
        meetUrl,
        makeupOf: makeupOf?.id ?? null,
      }),
    });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) return setError(body.error ?? "Não foi possível agendar.");
    setError("");
    setMeetUrl("");
    setMakeupOf(null);
    await refresh();
  }

  async function record(id: string) {
    setBusy(true);
    const res = await fetch(`/api/professor/agenda/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outcome, outcomeNote }),
    });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) return setError(body.error ?? "Não foi possível salvar.");
    setError("");
    setRecordingId(null);
    setOutcome(null);
    setOutcomeNote("");
    await refresh();
  }

  function startMakeup(session: ClassSession) {
    setMakeupOf(session);
    setStudentId(session.student_id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  if (!ready) return <div className="view"><p className="muted">Carregando…</p></div>;
  if (!isTeacher) return <div className="view"><p>Esta área é exclusiva da equipe da escola.</p></div>;

  const name = (id: string) => data?.studentNames[id] || "Aluno";

  function renderRecordForm(session: ClassSession) {
    return (
      <div style={{ display: "grid", gap: 8, marginTop: 10 }}>
        {(["given", "student_sick", "teacher_absent", "other"] as const).map((option) => (
          <label key={option} style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input type="radio" name={`outcome-${session.id}`} checked={outcome === option} onChange={() => setOutcome(option)} />
            {OUTCOME_TEXT[option]}
          </label>
        ))}
        {outcome === "other" && (
          <textarea rows={2} placeholder="Explique o motivo para a Livia decidir" value={outcomeNote} onChange={(e) => setOutcomeNote(e.target.value)} />
        )}
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn primary" disabled={busy || !outcome || (outcome === "other" && !outcomeNote.trim())} onClick={() => void record(session.id)}>Salvar registro</button>
          <button className="btn ghost" onClick={() => setRecordingId(null)}>Cancelar</button>
        </div>
      </div>
    );
  }

  function renderSession(session: ClassSession, showRecord: boolean) {
    const open = recordingId === session.id;
    return (
      <div key={session.id} className="card stat" style={{ marginBottom: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div>
            <b>{when(session.starts_at)}</b> · {name(session.student_id)}
            <div className="muted" style={{ fontSize: 13 }}>Professor(a): {data?.teacherNames[session.teacher_id] ?? "—"}{session.makeup_of ? " · reposição" : ""}</div>
          </div>
          <a className="btn light" href={session.meet_url} target="_blank" rel="noreferrer">Abrir Meet</a>
        </div>
        {session.recorded_at && session.outcome && (
          <p style={{ marginTop: 10 }}>
            <span className={`flag ${session.outcome === "given" ? "ok" : session.outcome === "other" ? "att" : "bad"}`}>{OUTCOME_TEXT[session.outcome]}</span>
            {session.outcome_note && <span className="muted"> · {session.outcome_note}</span>}
          </p>
        )}
        {showRecord && !session.recorded_at && (open ? renderRecordForm(session) : (
          <button className="btn primary" style={{ marginTop: 10 }} onClick={() => { setRecordingId(session.id); setOutcome(null); setOutcomeNote(""); }}>Registrar aula</button>
        ))}
        {session.recorded_at && session.makeup_required && !session.makeup_of && (
          <button className="btn light" style={{ marginTop: 10 }} onClick={() => startMakeup(session)}>Agendar reposição</button>
        )}
      </div>
    );
  }

  return <div className="view">
    <div className="eyebrow">Professor</div>
    <h1>Agenda de aulas</h1>
    <p className="muted">Aulas ao vivo pelo Google Meet. Registre o que aconteceu logo depois de cada aula.</p>
    {error && <p className="auth-msg err" style={{ maxWidth: "none" }}>{error}</p>}

    <form className="card stat" onSubmit={schedule} style={{ margin: "18px 0", display: "grid", gap: 10 }}>
      <b>{makeupOf ? `Reposição de ${name(makeupOf.student_id)} (aula de ${when(makeupOf.starts_at)})` : "Nova aula"}</b>
      {makeupOf
        ? <button type="button" className="btn ghost" onClick={() => setMakeupOf(null)}>Cancelar reposição</button>
        : <select value={studentId} onChange={(e) => setStudentId(e.target.value)} required>
            <option value="">Escolha o aluno</option>
            {students.map((s) => <option key={s.user_id} value={s.user_id}>{s.student_name || "Aluno sem nome"}</option>)}
          </select>}
      <input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} required />
      <input type="url" placeholder="Link do Google Meet (https://meet.google.com/...)" value={meetUrl} onChange={(e) => setMeetUrl(e.target.value)} required />
      <button className="btn primary" disabled={busy || (!makeupOf && !studentId)}>Agendar</button>
    </form>

    {liviaQueue.length > 0 && <>
      <h3>Para a Livia decidir</h3>
      {liviaQueue.map((s) => renderSession(s, false))}
    </>}

    <h3>Aulas sem registro (passadas)</h3>
    {pending.length === 0 && <p className="muted">Nenhuma aula passada sem registro.</p>}
    {pending.map((s) => renderSession(s, true))}

    <h3>Próximas aulas</h3>
    {upcoming.length === 0 && <p className="muted">Nenhuma aula agendada.</p>}
    {upcoming.map((s) => renderSession(s, true))}

    <h3>Já registradas</h3>
    {(data?.sessions ?? []).filter((s) => s.recorded_at).slice(-20).reverse().map((s) => renderSession(s, false))}
  </div>;
}
