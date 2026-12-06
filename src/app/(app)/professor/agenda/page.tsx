"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { AgendaCalendar, dayKey, type CalendarItem } from "@/components/AgendaCalendar";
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

function toneOf(s: ClassSession): CalendarItem["tone"] {
  if (!s.recorded_at) return "pending";
  if (s.outcome === "given") return "done";
  if (s.outcome === "other") return "bad";
  return "att";
}

export default function AgendaPage() {
  const { ready, isTeacher } = useProfile();
  const [calendar, setCalendar] = useState<AgendaData | null>(null);
  const [recent, setRecent] = useState<AgendaData | null>(null);
  const [students, setStudents] = useState<StudentActivity[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(0);

  const [selected, setSelected] = useState(dayKey(new Date()));

  // formulário de nova aula (ou reposição, quando makeupOf está preenchido)
  const [studentId, setStudentId] = useState("");
  const [studentQuery, setStudentQuery] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [meetUrl, setMeetUrl] = useState("");
  const [makeupOf, setMakeupOf] = useState<ClassSession | null>(null);

  // registro de aula em andamento
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<ClassSession["outcome"]>(null);
  const [outcomeNote, setOutcomeNote] = useState("");

  const fetchAgenda = useCallback(async (query: string) => {
    const res = await fetch(`/api/professor/agenda${query}`);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? "Erro ao carregar a agenda.");
    return body as AgendaData;
  }, []);

  // Aulas do mês visível no calendário (o calendário avisa quando o mês muda).
  const loadRange = useCallback(async (from: string, to: string) => {
    try {
      setCalendar(await fetchAgenda(`?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`));
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar a agenda.");
    }
  }, [fetchAgenda]);

  // Lista de pendências: aulas recentes e próximas.
  const refreshRecent = useCallback(async () => {
    setNow(Date.now());
    try {
      setRecent(await fetchAgenda(""));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar a agenda.");
    }
  }, [fetchAgenda]);

  useEffect(() => {
    if (!ready || !isTeacher) return;
    const timer = window.setTimeout(() => {
      setStartsAt(`${dayKey(new Date())}T19:00`);
      void refreshRecent();
      void listStudentActivity().then(({ data: rows }) => setStudents(rows));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [ready, isTeacher, refreshRecent]);

  const calendarItems: CalendarItem[] = useMemo(
    () => (calendar?.sessions ?? []).map((s) => ({
      id: s.id,
      starts_at: s.starts_at,
      label: calendar?.studentNames[s.student_id] || "Aluno",
      tone: toneOf(s),
    })),
    [calendar],
  );

  const dayList = useMemo(
    () => (calendar?.sessions ?? []).filter((s) => dayKey(new Date(s.starts_at)) === selected),
    [calendar, selected],
  );

  const pending = useMemo(
    () => (recent?.sessions ?? []).filter((s) => Date.parse(s.starts_at) < now - 3 * 36e5 && !s.recorded_at),
    [recent, now],
  );
  const liviaQueue = useMemo(() => (recent?.sessions ?? []).filter((s) => s.needs_livia_decision), [recent]);

  function pickDay(key: string) {
    setSelected(key);
    setStartsAt(`${key}T19:00`);
  }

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
    // Mostra o mês da aula nova e atualiza as pendências.
    const d = new Date(startsAt);
    await loadRange(new Date(d.getFullYear(), d.getMonth(), 1 - 7).toISOString(), new Date(d.getFullYear(), d.getMonth() + 1, 7).toISOString());
    await refreshRecent();
    setSelected(dayKey(d));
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
    await refreshRecent();
    setCalendar(calendar ? { ...calendar, sessions: calendar.sessions.map((s) => (s.id === id ? body.session : s)) } : calendar);
  }

  function startMakeup(session: ClassSession) {
    setMakeupOf(session);
    setStudentId(session.student_id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  if (!ready) return <div className="view"><p className="muted">Carregando…</p></div>;
  if (!isTeacher) return <div className="view"><p>Esta área é exclusiva da equipe da escola.</p></div>;

  const name = (s: ClassSession, source: AgendaData | null) => source?.studentNames[s.student_id] || "Aluno";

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
          <textarea
            rows={2}
            placeholder="Explique o motivo para a Livia decidir"
            value={outcomeNote}
            onChange={(e) => setOutcomeNote(e.target.value)}
            // Mesmo visual do `.field input` (globals.css): o reset do Tailwind tira a borda de textarea sem classe.
            style={{ width: "100%", border: "1.5px solid var(--line)", background: "var(--panel-2)", color: "var(--ink)", borderRadius: 10, padding: "11px 13px", fontSize: 15, fontFamily: "inherit" }}
          />
        )}
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn primary" disabled={busy || !outcome || (outcome === "other" && !outcomeNote.trim())} onClick={() => void record(session.id)}>Salvar registro</button>
          <button className="btn ghost" onClick={() => setRecordingId(null)}>Cancelar</button>
        </div>
      </div>
    );
  }

  function renderSession(session: ClassSession, source: AgendaData | null, showRecord: boolean) {
    const open = recordingId === session.id;
    return (
      <div key={session.id} className="card stat" style={{ marginBottom: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div>
            <b>{when(session.starts_at)}</b> · {name(session, source)}
            <div className="muted" style={{ fontSize: 13 }}>Professor(a): {source?.teacherNames[session.teacher_id] ?? "—"}{session.makeup_of ? " · reposição" : ""}</div>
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

  const selectedLabel = new Date(selected + "T12:00:00").toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" });

  return <div className="view">
    <div className="eyebrow">Professor</div>
    <h1>Agenda de aulas</h1>
    <p className="muted">Clique em um dia para ver as aulas e agendar. Registre o que aconteceu logo depois de cada aula.</p>
    {error && <p className="auth-msg err" style={{ maxWidth: "none" }}>{error}</p>}

    <div style={{ margin: "18px 0" }}>
      <AgendaCalendar items={calendarItems} selected={selected} onSelect={pickDay} onRangeChange={loadRange} />
    </div>

    <h3 style={{ textTransform: "capitalize" }}>{selectedLabel}</h3>

    <form className="card stat" onSubmit={schedule} style={{ margin: "10px 0 18px", display: "grid", gap: 10 }}>
      <b>{makeupOf ? `Reposição de ${recent?.studentNames[makeupOf.student_id] || "aluno"} (aula de ${when(makeupOf.starts_at)})` : "Agendar aula"}</b>
      {makeupOf
        ? <button type="button" className="btn ghost" onClick={() => setMakeupOf(null)}>Cancelar reposição</button>
        : <div style={{ display: "grid", gap: 8 }}>
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor="agenda-busca-aluno">Aluno</label>
              <input id="agenda-busca-aluno" type="search" placeholder="Buscar aluno pelo nome" value={studentQuery} onChange={(e) => setStudentQuery(e.target.value)} />
            </div>
            {students.length === 0 && <span className="muted" style={{ fontSize: 13 }}>Nenhum aluno carregado. Recarregue a página.</span>}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {students
                .filter((s) => (s.student_name || "").toLowerCase().includes(studentQuery.trim().toLowerCase()))
                .map((s) => {
                  const chosen = s.user_id === studentId;
                  return (
                    <button
                      key={s.user_id}
                      type="button"
                      onClick={() => setStudentId(s.user_id)}
                      style={{
                        padding: "8px 14px",
                        borderRadius: 999,
                        border: chosen ? "2px solid #8b1e3f" : "1px solid #d9d2c6",
                        background: chosen ? "#8b1e3f" : "#fff",
                        color: chosen ? "#fff" : "#1f2a3d",
                        cursor: "pointer",
                        fontWeight: chosen ? 700 : 500,
                      }}
                    >
                      {s.student_name || "Aluno sem nome"}
                    </button>
                  );
                })}
            </div>
          </div>}
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="agenda-data">Data e horário</label>
        <input id="agenda-data" type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} required />
      </div>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="agenda-meet">Link do Google Meet</label>
        <input id="agenda-meet" type="url" placeholder="https://meet.google.com/abc-defg-hij" value={meetUrl} onChange={(e) => setMeetUrl(e.target.value)} required />
      </div>
      {(!makeupOf && !studentId) || !meetUrl.trim() ? (
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          {!makeupOf && !studentId ? "Escolha o aluno" : "Cole o link do Meet"} para liberar o agendamento.
        </p>
      ) : null}
      <button className="btn gold" style={{ justifySelf: "start", minWidth: 180 }} disabled={busy || (!makeupOf && !studentId) || !meetUrl.trim()}>
        {busy ? "Agendando…" : "Agendar aula"}
      </button>
    </form>

    {dayList.length === 0 && <p className="muted">Nenhuma aula neste dia.</p>}
    {dayList.map((s) => renderSession(s, calendar, true))}

    {liviaQueue.length > 0 && <>
      <h3>Para a Livia decidir</h3>
      {liviaQueue.map((s) => renderSession(s, recent, false))}
    </>}

    <h3>Aulas sem registro (passadas)</h3>
    {pending.length === 0 && <p className="muted">Nenhuma aula passada sem registro.</p>}
    {pending.map((s) => renderSession(s, recent, true))}
  </div>;
}
