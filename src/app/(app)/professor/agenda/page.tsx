"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AgendaCalendar, dayKey, type CalendarItem } from "@/components/AgendaCalendar";
import { listStudentActivity, type StudentActivity } from "@/lib/activity";
import { useProfile } from "@/lib/profile";

type ClassSession = {
  id: string;
  teacher_id: string;
  student_id: string | null;
  student_label: string | null; // aluno sem cadastro (aula trazida do Google Agenda)
  starts_at: string;
  ends_at: string | null;
  meet_url: string;
  google_event_id: string | null;
  makeup_of: string | null;
  outcome: "given" | "student_sick" | "teacher_absent" | "other" | null;
  outcome_note: string | null;
  makeup_required: boolean | null;
  needs_livia_decision: boolean;
  recorded_at: string | null;
  diary: string | null; // diário da aula (só em aula dada; só a equipe vê)
  diary_updated_at: string | null;
};

const DIARY_MAX = 4000;
const DIARY_HINT = "Como foi a aula: o que vocês trabalharam, como o aluno foi e o que fica para a próxima.";

type TeamMember = { id: string; name: string; meetUrl: string | null };

type AgendaData = {
  sessions: ClassSession[];
  studentNames: Record<string, string>;
  teacherNames: Record<string, string>;
  team: TeamMember[];
  me: string;
  myGoogle: { email: string | null; connectedAt: string } | null;
};

type MeetPerson = { name: string; kind: string; joinedAt: string | null; leftAt: string | null; minutes: number; sessions: number };
type MeetReport =
  | { ok: true; meetingCode: string; googleEmail: string | null; space: string; meetings: { startedAt: string | null; endedAt: string | null; minutes: number | null; people: MeetPerson[] }[] }
  | { ok: false; stage: string; status?: number | null; message: string };

type CalendarSync =
  | {
      ok: true;
      classes: number;
      created: number;
      updated: number;
      cancelled: number;
      withoutAccount: string[];
      pending: { titleKey: string; title: string; suggestedLabel: string; count: number; nextStart: string }[];
    }
  | { ok: false; stage: string; status?: number | null; message: string };

const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "—");

const OUTCOME_TEXT: Record<NonNullable<ClassSession["outcome"]>, string> = {
  given: "Aula dada",
  student_sick: "Aluno doente (reposição)",
  teacher_absent: "Professor(a) faltou (reposição)",
  other: "Outro motivo (Livia decide)",
};

// Mesmo visual do `.field input` (globals.css). O reset do Tailwind (preflight) tira borda e fundo
// de select/textarea, e o projeto só devolve a aparência para `input` dentro de `.field`.
const FIELD_STYLE = {
  width: "100%",
  marginTop: 5,
  border: "1.5px solid var(--line)",
  background: "var(--panel-2)",
  color: "var(--ink)",
  borderRadius: 10,
  padding: "11px 13px",
  fontSize: 15,
  fontFamily: "inherit",
} as const;

function when(value: string) {
  return new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

/** ISO → valor de <input type="datetime-local"> no fuso do navegador (AAAA-MM-DDTHH:mm). */
function toLocalInput(iso: string) {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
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
  const [teacherId, setTeacherId] = useState(""); // vazio = quem está logado
  const [startsAt, setStartsAt] = useState("");
  const [makeupOf, setMakeupOf] = useState<ClassSession | null>(null);

  // sala fixa do Meet de quem está logado
  const [editingRoom, setEditingRoom] = useState(false);
  const [roomInput, setRoomInput] = useState("");
  const [roomMsg, setRoomMsg] = useState("");
  const lastRange = useRef<{ from: string; to: string } | null>(null);

  // aula aberta na janela de detalhes (clique na aula do calendário)
  const [openId, setOpenId] = useState<string | null>(null);

  // conexão com o Google Meet (teste de presença)
  const [googleMsg, setGoogleMsg] = useState("");
  const [meetReport, setMeetReport] = useState<MeetReport | null>(null);
  const [testing, setTesting] = useState(false);
  const [calendarSync, setCalendarSync] = useState<CalendarSync | null>(null);
  // Títulos do Google aguardando confirmação: aluno escolhido (id) ou nome digitado, por título.
  const [pendingChoice, setPendingChoice] = useState<Record<string, { studentId: string; label: string }>>({});
  const [pendingMsg, setPendingMsg] = useState("");
  const [syncing, setSyncing] = useState(false);

  // edição e cancelamento de aula (uma aula por vez)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editStudentId, setEditStudentId] = useState("");
  const [editTeacherId, setEditTeacherId] = useState("");
  const [editStartsAt, setEditStartsAt] = useState("");
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");

  // registro de aula em andamento
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<ClassSession["outcome"]>(null);
  const [outcomeNote, setOutcomeNote] = useState("");
  const [diary, setDiary] = useState("");

  // diário da aula em edição (aula já registrada como dada)
  const [diaryId, setDiaryId] = useState<string | null>(null);

  const fetchAgenda = useCallback(async (query: string) => {
    const res = await fetch(`/api/professor/agenda${query}`);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? "Erro ao carregar a agenda.");
    return body as AgendaData;
  }, []);

  // Aulas do mês visível no calendário (o calendário avisa quando o mês muda).
  const loadRange = useCallback(async (from: string, to: string) => {
    lastRange.current = { from, to };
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
      label: (s.student_id && calendar?.studentNames[s.student_id]) || s.student_label || "Aluno",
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

  const openSession = openId ? (calendar?.sessions ?? []).find((s) => s.id === openId) ?? null : null;

  // Volta da tela do Google: ?google=conectado|erro&motivo=... vira aviso e sai da barra de endereço.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const result = params.get("google");
      if (!result) return;
      setGoogleMsg(result === "conectado" ? "Google conectado. Agora clique em Trazer aulas do Google Agenda." : `Não conectou: ${params.get("motivo") ?? "erro desconhecido"}`);
      window.history.replaceState(null, "", window.location.pathname);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  // Esc fecha a janela de detalhes.
  useEffect(() => {
    if (!openId) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpenId(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId]);

  // Professor da aula: o escolhido no formulário ou, por padrão, quem está logado.
  const team = recent?.team ?? [];
  const me = recent?.me ?? "";
  const myRoom = team.find((t) => t.id === me)?.meetUrl ?? null;
  const lessonTeacherId = teacherId || me;
  const lessonTeacher = team.find((t) => t.id === lessonTeacherId);
  const lessonRoom = lessonTeacher?.meetUrl ?? null;

  async function saveRoom(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const res = await fetch("/api/professor/sala", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ meetUrl: roomInput }),
    });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) return setRoomMsg(body.error ?? "Não foi possível salvar a sala.");
    setRoomMsg(body.updatedSessions ? `Sala salva. ${body.updatedSessions} próxima(s) aula(s) atualizada(s).` : "Sala salva.");
    setEditingRoom(false);
    setRoomInput("");
    await refreshRecent();
    if (lastRange.current) await loadRange(lastRange.current.from, lastRange.current.to);
  }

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
        studentId: makeupOf ? null : studentId, // reposição: o servidor usa o aluno da aula original
        teacherId: lessonTeacherId,
        startsAt: new Date(startsAt).toISOString(),
        makeupOf: makeupOf?.id ?? null,
      }),
    });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) return setError(body.error ?? "Não foi possível agendar.");
    setError("");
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
      body: JSON.stringify({ outcome, outcomeNote, diary: outcome === "given" ? diary : "" }),
    });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) return setError(body.error ?? "Não foi possível salvar.");
    setError("");
    setRecordingId(null);
    setOutcome(null);
    setOutcomeNote("");
    setDiary("");
    await refreshRecent();
    setCalendar(calendar ? { ...calendar, sessions: calendar.sessions.map((s) => (s.id === id ? body.session : s)) } : calendar);
  }

  async function saveDiary(id: string) {
    setBusy(true);
    const res = await fetch(`/api/professor/agenda/${id}/diario`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diary }),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(body.error ?? "Não foi possível salvar o diário.");
    setError("");
    setDiaryId(null);
    setDiary("");
    const swap = (data: AgendaData | null) =>
      data ? { ...data, sessions: data.sessions.map((s) => (s.id === id ? body.session : s)) } : data;
    setCalendar(swap);
    setRecent(swap);
  }

  function startMakeup(session: ClassSession) {
    setMakeupOf(session);
    setStudentId(session.student_id ?? "");
    setOpenId(null);
    document.getElementById("agenda-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // Abre um modo de ação na aula e fecha os outros (registrar, editar, cancelar, diário).
  function chooseMode(session: ClassSession, mode: "record" | "edit" | "cancel" | "diary" | null) {
    setRecordingId(mode === "record" ? session.id : null);
    setEditingId(mode === "edit" ? session.id : null);
    setCancellingId(mode === "cancel" ? session.id : null);
    setDiaryId(mode === "diary" ? session.id : null);
    if (mode === "record") { setOutcome(null); setOutcomeNote(""); setDiary(""); }
    if (mode === "diary") setDiary(session.diary ?? "");
    if (mode === "edit") {
      setEditStudentId(session.student_id ?? "");
      setEditTeacherId(session.teacher_id);
      setEditStartsAt(toLocalInput(session.starts_at));
    }
    if (mode === "cancel") setCancelReason("");
  }

  async function testMeet() {
    setTesting(true);
    setMeetReport(null);
    const res = await fetch("/api/professor/google/teste");
    const body = await res.json().catch(() => ({ ok: false, stage: "rede", message: "Sem resposta do servidor." }));
    setTesting(false);
    setMeetReport(body as MeetReport);
  }

  async function syncCalendar() {
    setSyncing(true);
    setCalendarSync(null);
    const res = await fetch("/api/professor/google/sincronizar-agenda", { method: "POST" });
    const body = await res.json().catch(() => ({ ok: false, stage: "rede", message: "Sem resposta do servidor." }));
    setSyncing(false);
    setCalendarSync(body as CalendarSync);
    if ((body as CalendarSync).ok) await reloadAgenda();
  }

  async function confirmTitle(titleKey: string, isClass: boolean, suggestedLabel: string) {
    const choice = pendingChoice[titleKey] ?? { studentId: "", label: suggestedLabel };
    setPendingMsg("");
    const res = await fetch("/api/professor/google/vinculos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ titleKey, isClass, studentId: choice.studentId || undefined, studentLabel: choice.studentId ? undefined : choice.label }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setPendingMsg(body.error ?? "Não foi possível salvar.");
      return;
    }
    await syncCalendar();
  }

  async function disconnectGoogle(wipe: boolean) {
    const question = wipe
      ? "Desconectar o Google e apagar o que veio do Google Agenda?\n\nAs aulas trazidas do Google que ainda não foram registradas serão apagadas. Aulas já registradas ficam (são registro da escola), sem ligação com o Google. Não dá para desfazer."
      : "Desconectar o Google? A plataforma deixa de ler o Google Agenda e a presença do Meet. As aulas já trazidas continuam na agenda.";
    if (!window.confirm(question)) return;
    const res = await fetch(`/api/professor/google/conectar${wipe ? "?apagarDados=1" : ""}`, { method: "DELETE" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) setGoogleMsg(body.error ?? "Não foi possível desconectar.");
    else if (wipe) setGoogleMsg(`Google desconectado. Apagadas: ${body.deletedClasses ?? 0} aula(s) trazidas do Google. Mantidas sem ligação com o Google: ${body.keptRecordedClasses ?? 0} aula(s) já registradas.`);
    else setGoogleMsg("Google desconectado. As aulas já trazidas continuam na agenda.");
    setMeetReport(null);
    setCalendarSync(null);
    await reloadAgenda();
  }

  async function reloadAgenda() {
    await refreshRecent();
    if (lastRange.current) await loadRange(lastRange.current.from, lastRange.current.to);
  }

  async function saveEdit(id: string) {
    setBusy(true);
    const res = await fetch(`/api/professor/agenda/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ studentId: editStudentId, teacherId: editTeacherId, startsAt: new Date(editStartsAt).toISOString() }),
    });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) return setError(body.error ?? "Não foi possível salvar a alteração.");
    setError("");
    setEditingId(null);
    setSelected(dayKey(new Date(editStartsAt)));
    await reloadAgenda();
  }

  async function cancelClass(id: string) {
    setBusy(true);
    const res = await fetch(`/api/professor/agenda/${id}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: cancelReason }),
    });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) return setError(body.error ?? "Não foi possível cancelar a aula.");
    setError("");
    setCancellingId(null);
    setOpenId(null);
    await reloadAgenda();
  }

  if (!ready) return <div className="view"><p className="muted">Carregando…</p></div>;
  if (!isTeacher) return <div className="view"><p>Esta área é exclusiva da equipe da escola.</p></div>;

  const name = (s: ClassSession, source: AgendaData | null) =>
    (s.student_id && source?.studentNames[s.student_id]) || s.student_label || "Aluno";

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
            style={FIELD_STYLE}
          />
        )}
        {outcome === "given" && (
          <div>
            <label htmlFor={`diario-novo-${session.id}`} style={{ fontSize: 13, fontWeight: 600 }}>Diário da aula (opcional)</label>
            <textarea
              id={`diario-novo-${session.id}`}
              rows={4}
              maxLength={DIARY_MAX}
              placeholder={DIARY_HINT}
              value={diary}
              onChange={(e) => setDiary(e.target.value)}
              style={FIELD_STYLE}
            />
          </div>
        )}
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn primary" disabled={busy || !outcome || (outcome === "other" && !outcomeNote.trim())} onClick={() => void record(session.id)}>Salvar registro</button>
          <button className="btn ghost" onClick={() => chooseMode(session, null)}>Voltar</button>
        </div>
      </div>
    );
  }

  function renderEditForm(session: ClassSession) {
    return (
      <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
        <div className="field" style={{ margin: 0 }}>
          <label htmlFor={`edit-aluno-${session.id}`}>Aluno</label>
          <select id={`edit-aluno-${session.id}`} value={editStudentId} onChange={(e) => setEditStudentId(e.target.value)} style={FIELD_STYLE}>
            {[...students]
              .sort((a, b) => (a.student_name || "").localeCompare(b.student_name || "", "pt-BR"))
              .map((s) => <option key={s.user_id} value={s.user_id}>{s.student_name || "Aluno sem nome"}</option>)}
          </select>
        </div>
        {team.length > 1 && (
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor={`edit-prof-${session.id}`}>Professor(a)</label>
            <select id={`edit-prof-${session.id}`} value={editTeacherId} onChange={(e) => setEditTeacherId(e.target.value)} style={FIELD_STYLE}>
              {team.map((t) => <option key={t.id} value={t.id}>{t.name}{t.meetUrl ? "" : " (sem sala do Meet)"}</option>)}
            </select>
          </div>
        )}
        <div className="field" style={{ margin: 0 }}>
          <label htmlFor={`edit-data-${session.id}`}>Data e horário</label>
          <input id={`edit-data-${session.id}`} type="datetime-local" value={editStartsAt} onChange={(e) => setEditStartsAt(e.target.value)} />
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn gold" disabled={busy || !editStudentId || !editStartsAt} onClick={() => void saveEdit(session.id)}>Salvar alteração</button>
          <button className="btn ghost" onClick={() => chooseMode(session, null)}>Voltar</button>
        </div>
      </div>
    );
  }

  function renderCancelForm(session: ClassSession) {
    return (
      <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
        <p className="muted" style={{ margin: 0, fontSize: 14 }}>A aula sai da agenda do professor e do aluno. O cancelamento fica guardado no histórico.</p>
        <textarea rows={2} placeholder="Motivo (opcional)" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} style={FIELD_STYLE} />
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn primary" disabled={busy} onClick={() => void cancelClass(session.id)}>Confirmar cancelamento</button>
          <button className="btn ghost" onClick={() => chooseMode(session, null)}>Voltar</button>
        </div>
      </div>
    );
  }

  // Diário da aula: aparece só em aula registrada como dada. Mostra o texto ou o campo para escrever.
  function renderDiary(session: ClassSession) {
    if (session.outcome !== "given") return null;
    const box = { marginTop: 10, padding: "10px 12px", border: "1px solid var(--line)", borderRadius: 10, background: "var(--panel-2)" } as const;
    if (diaryId === session.id) {
      return (
        <div style={{ display: "grid", gap: 8, marginTop: 10 }}>
          <label htmlFor={`diario-${session.id}`} style={{ fontSize: 13, fontWeight: 600 }}>Diário da aula</label>
          <textarea
            id={`diario-${session.id}`}
            rows={5}
            maxLength={DIARY_MAX}
            placeholder={DIARY_HINT}
            value={diary}
            onChange={(e) => setDiary(e.target.value)}
            style={{ ...FIELD_STYLE, marginTop: 0 }}
            autoFocus
          />
          <span className="muted" style={{ fontSize: 12 }}>Só a equipe da escola vê. {diary.length}/{DIARY_MAX}</span>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn primary" disabled={busy || diary.trim() === (session.diary ?? "")} onClick={() => void saveDiary(session.id)}>Salvar diário</button>
            <button className="btn ghost" onClick={() => chooseMode(session, null)}>Voltar</button>
          </div>
        </div>
      );
    }
    if (session.diary) {
      return (
        <div style={box}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <b style={{ fontSize: 13 }}>Diário da aula</b>
            <button className="btn ghost" style={{ padding: "4px 10px", fontSize: 13 }} onClick={() => chooseMode(session, "diary")}>Editar</button>
          </div>
          <p style={{ margin: "6px 0 0", whiteSpace: "pre-wrap", fontSize: 14 }}>{session.diary}</p>
          {session.diary_updated_at && <span className="muted" style={{ fontSize: 12 }}>Atualizado em {when(session.diary_updated_at)}</span>}
        </div>
      );
    }
    return <button className="btn light" style={{ marginTop: 10 }} onClick={() => chooseMode(session, "diary")}>Escrever diário da aula</button>;
  }

  function renderSession(session: ClassSession, source: AgendaData | null, showRecord: boolean) {
    return (
      <div key={session.id} className="card stat" style={{ marginBottom: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div>
            <b>{when(session.starts_at)}{session.ends_at ? `–${clock(session.ends_at)}` : ""}</b> · {name(session, source)}
            <div className="muted" style={{ fontSize: 13 }}>
              Professor(a): {source?.teacherNames[session.teacher_id] ?? "—"}
              {session.makeup_of ? " · reposição" : ""}
              {session.google_event_id ? " · do Google Agenda" : ""}
              {!session.student_id ? " · aluno sem cadastro na plataforma" : ""}
            </div>
          </div>
          <a className="btn light" href={session.meet_url} target="_blank" rel="noreferrer">Abrir Meet</a>
        </div>
        {session.recorded_at && session.outcome && (
          <p style={{ marginTop: 10 }}>
            <span className={`flag ${session.outcome === "given" ? "ok" : session.outcome === "other" ? "att" : "bad"}`}>{OUTCOME_TEXT[session.outcome]}</span>
            {session.outcome_note && <span className="muted"> · {session.outcome_note}</span>}
          </p>
        )}
        {session.recorded_at && renderDiary(session)}
        {!session.recorded_at && (
          showRecord && recordingId === session.id ? renderRecordForm(session)
            : editingId === session.id ? renderEditForm(session)
              : cancellingId === session.id ? renderCancelForm(session)
                : (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 10 }}>
                    {showRecord && <button className="btn primary" onClick={() => chooseMode(session, "record")}>Registrar aula</button>}
                    {/* Aula do Google Agenda: o horário muda lá (aqui seria desfeito na próxima sincronia). */}
                    {!session.google_event_id && <button className="btn light" onClick={() => chooseMode(session, "edit")}>Editar</button>}
                    <button className="btn ghost" onClick={() => chooseMode(session, "cancel")}>Cancelar aula</button>
                    {session.google_event_id && <span className="muted" style={{ fontSize: 13 }}>Para mudar o horário, mude no Google Agenda.</span>}
                  </div>
                )
        )}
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
    <p className="muted">Clique em um dia para ver as aulas e agendar. Registre o que aconteceu logo depois de cada aula e escreva o diário: um resumo curto de como foi.</p>
    {error && <p className="auth-msg err" style={{ maxWidth: "none" }}>{error}</p>}

    {recent && (
      <div className="card stat" style={{ margin: "18px 0 0", display: "grid", gap: 10 }}>
        <b>Minha sala do Meet</b>
        {myRoom && !editingRoom ? (
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span className="muted" style={{ wordBreak: "break-all" }}>{myRoom}</span>
            <a className="btn light" href={myRoom} target="_blank" rel="noreferrer">Abrir sala</a>
            <button type="button" className="btn ghost" onClick={() => { setEditingRoom(true); setRoomInput(myRoom); setRoomMsg(""); }}>Trocar link</button>
          </div>
        ) : (
          <form onSubmit={saveRoom} style={{ display: "grid", gap: 10 }}>
            <p className="muted" style={{ margin: 0, fontSize: 14 }}>
              Cadastre uma vez o link fixo da sua sala. Todas as suas aulas usam esse link automaticamente.
              Para criar: meet.google.com → Nova reunião → Criar uma reunião para depois → copiar o link.
            </p>
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor="agenda-sala">Link da sala</label>
              <input id="agenda-sala" type="url" placeholder="https://meet.google.com/abc-defg-hij" value={roomInput} onChange={(e) => setRoomInput(e.target.value)} required />
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn gold" disabled={busy || !roomInput.trim()}>Salvar sala</button>
              {myRoom && <button type="button" className="btn ghost" onClick={() => { setEditingRoom(false); setRoomMsg(""); }}>Cancelar</button>}
            </div>
          </form>
        )}
        {roomMsg && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{roomMsg}</p>}
      </div>
    )}

    {recent && myRoom && (
      <div className="card stat" style={{ margin: "12px 0 0", display: "grid", gap: 10 }}>
        <b>Google Agenda e Meet</b>
        {recent.myGoogle ? (
          <>
            <p className="muted" style={{ margin: 0, fontSize: 14 }}>
              Conectado{recent.myGoogle.email ? ` como ${recent.myGoogle.email}` : ""}.
              {" "}<b>Trazer aulas</b> copia para esta agenda as aulas do seu Google Agenda (de hoje até 90 dias à frente) e deixa igual ao Google: horário mudado lá muda aqui, aula apagada lá é cancelada aqui. O que você registrar aqui não é mexido. Evento com Meet de um título novo só entra depois que você confirmar que é aula.
            </p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" className="btn gold" disabled={syncing} onClick={() => void syncCalendar()}>{syncing ? "Trazendo do Google…" : "Trazer aulas do Google Agenda"}</button>
              <button type="button" className="btn light" disabled={testing} onClick={() => void testMeet()}>{testing ? "Consultando o Google…" : "Testar relatório do Meet"}</button>
              <button type="button" className="btn ghost" onClick={() => void disconnectGoogle(false)}>Desconectar</button>
              <button type="button" className="btn ghost" onClick={() => void disconnectGoogle(true)}>Desconectar e apagar dados do Google</button>
            </div>
          </>
        ) : (
          <>
            <p className="muted" style={{ margin: 0, fontSize: 14 }}>
              Conecte a conta Google onde ficam as suas aulas para a plataforma trazer as aulas do Google Agenda e ler quem entrou no Meet. É só leitura: a plataforma nunca muda nada no seu Google.
            </p>
            <a className="btn gold" style={{ justifySelf: "start" }} href="/api/professor/google/conectar">Conectar Google Meet</a>
          </>
        )}
        {googleMsg && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{googleMsg}</p>}

        {calendarSync && !calendarSync.ok && (
          <p className="auth-msg err" style={{ maxWidth: "none", margin: 0 }}>
            Não trouxe as aulas (etapa: {calendarSync.stage}{calendarSync.status ? `, código ${calendarSync.status}` : ""}): {calendarSync.message}
          </p>
        )}
        {calendarSync && calendarSync.ok && (
          <div style={{ borderTop: "1px solid var(--line)", paddingTop: 10, display: "grid", gap: 4, fontSize: 14 }}>
            <b>Pronto: {calendarSync.classes} aula(s) no Google Agenda nos próximos 90 dias.</b>
            <span>{calendarSync.created} nova(s) · {calendarSync.updated} atualizada(s) · {calendarSync.cancelled} cancelada(s) porque saíram do Google.</span>
            {calendarSync.withoutAccount.length > 0 && (
              <span className="muted">Alunos sem cadastro na plataforma (entram só com o nome, não veem a aula): {calendarSync.withoutAccount.join(", ")}.</span>
            )}
          </div>
        )}
        {calendarSync && calendarSync.ok && calendarSync.pending.length > 0 && (
          <div style={{ borderTop: "1px solid var(--line)", paddingTop: 10, display: "grid", gap: 10, fontSize: 14 }}>
            <b>Aguardando confirmação: {calendarSync.pending.length} título(s) com link do Meet</b>
            <span className="muted">
              Estes eventos não foram trazidos e nada deles foi guardado. Confirme se é aula (e de quem) ou marque &quot;Não é aula&quot; para a plataforma ignorar nas próximas vezes.
            </span>
            {calendarSync.pending.map((p) => {
              const choice = pendingChoice[p.titleKey] ?? { studentId: "", label: p.suggestedLabel };
              const setChoice = (c: { studentId: string; label: string }) => setPendingChoice((prev) => ({ ...prev, [p.titleKey]: c }));
              return (
                <div key={p.titleKey} style={{ display: "grid", gap: 6, padding: 10, border: "1px solid var(--line)", borderRadius: 10 }}>
                  <span><b>{p.title}</b> <span className="muted">· próxima {when(p.nextStart)} · {p.count}x nos próximos 90 dias</span></span>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end" }}>
                    <div style={{ minWidth: 220, flex: 1 }}>
                      <label htmlFor={`pend-aluno-${p.titleKey}`} style={{ fontSize: 13 }}>Aluno cadastrado</label>
                      <select id={`pend-aluno-${p.titleKey}`} value={choice.studentId} onChange={(e) => setChoice({ ...choice, studentId: e.target.value })} style={FIELD_STYLE}>
                        <option value="">Sem cadastro (só o nome)</option>
                        {[...students]
                          .sort((a, b) => (a.student_name || "").localeCompare(b.student_name || "", "pt-BR"))
                          .map((st) => <option key={st.user_id} value={st.user_id}>{st.student_name || "Aluno sem nome"}</option>)}
                      </select>
                    </div>
                    {!choice.studentId && (
                      <div className="field" style={{ margin: 0, minWidth: 160 }}>
                        <label htmlFor={`pend-nome-${p.titleKey}`} style={{ fontSize: 13 }}>Nome do aluno</label>
                        <input id={`pend-nome-${p.titleKey}`} value={choice.label} onChange={(e) => setChoice({ ...choice, label: e.target.value })} />
                      </div>
                    )}
                    <button type="button" className="btn gold" disabled={syncing} onClick={() => void confirmTitle(p.titleKey, true, p.suggestedLabel)}>É aula</button>
                    <button type="button" className="btn ghost" disabled={syncing} onClick={() => void confirmTitle(p.titleKey, false, p.suggestedLabel)}>Não é aula</button>
                  </div>
                </div>
              );
            })}
            {pendingMsg && <p className="auth-msg err" style={{ maxWidth: "none", margin: 0 }}>{pendingMsg}</p>}
          </div>
        )}
        {meetReport && !meetReport.ok && (
          <p className="auth-msg err" style={{ maxWidth: "none", margin: 0 }}>
            Não funcionou (etapa: {meetReport.stage}{meetReport.status ? `, código ${meetReport.status}` : ""}): {meetReport.message}
          </p>
        )}
        {meetReport && meetReport.ok && meetReport.meetings.length === 0 && (
          <p style={{ margin: 0 }}>A conexão funciona, mas o Google não tem reuniões registradas nesta sala. Faça uma reunião de alguns minutos e teste de novo uns 10 minutos depois de sair.</p>
        )}
        {meetReport && meetReport.ok && meetReport.meetings.map((m, i) => (
          <div key={i} style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }}>
            <b>{m.startedAt ? when(m.startedAt) : "—"} → {m.endedAt ? clock(m.endedAt) : "em andamento"}</b>
            <span className="muted"> · {m.minutes ?? "—"} min</span>
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {m.people.map((p, j) => (
                <li key={j} style={{ fontSize: 14 }}>
                  {p.name} <span className="muted">({p.kind})</span> · entrou {clock(p.joinedAt)} · saiu {clock(p.leftAt)} · <b>{p.minutes} min</b>
                  {p.sessions > 1 ? <span className="muted"> em {p.sessions} entradas</span> : null}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    )}

    <div style={{ margin: "18px 0" }}>
      <AgendaCalendar items={calendarItems} selected={selected} onSelect={pickDay} onRangeChange={loadRange} onOpenItem={(id) => { setOpenId(id); setRecordingId(null); setEditingId(null); setCancellingId(null); setDiaryId(null); }} />
    </div>

    <h3 style={{ textTransform: "capitalize" }}>{selectedLabel}</h3>
    {dayList.length === 0 && <p className="muted">Nenhuma aula neste dia.</p>}
    {dayList.map((s) => renderSession(s, calendar, true))}

    <form id="agenda-form" className="card stat" onSubmit={schedule} style={{ margin: "10px 0 18px", display: "grid", gap: 10 }}>
      <b>{makeupOf ? `Reposição de ${name(makeupOf, recent)} (aula de ${when(makeupOf.starts_at)})` : "Agendar aula"}</b>
      {makeupOf
        ? <button type="button" className="btn ghost" onClick={() => setMakeupOf(null)}>Cancelar reposição</button>
        : <div className="field" style={{ margin: 0 }}>
            <label htmlFor="agenda-aluno">Aluno</label>
            {/* `.field` só estiliza input; o select recebe o mesmo visual aqui (o reset do Tailwind tira a borda). */}
            <select id="agenda-aluno" value={studentId} onChange={(e) => setStudentId(e.target.value)} required style={FIELD_STYLE}>
              <option value="">{students.length === 0 ? "Nenhum aluno carregado. Recarregue a página." : "Escolha o aluno"}</option>
              {[...students]
                .sort((a, b) => (a.student_name || "").localeCompare(b.student_name || "", "pt-BR"))
                .map((s) => <option key={s.user_id} value={s.user_id}>{s.student_name || "Aluno sem nome"}</option>)}
            </select>
          </div>}
      {team.length > 1 && (
        <div className="field" style={{ margin: 0 }}>
          <label htmlFor="agenda-professor">Professor(a)</label>
          <select id="agenda-professor" value={lessonTeacherId} onChange={(e) => setTeacherId(e.target.value)} style={FIELD_STYLE}>
            {team.map((t) => <option key={t.id} value={t.id}>{t.name}{t.meetUrl ? "" : " (sem sala do Meet)"}</option>)}
          </select>
        </div>
      )}
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="agenda-data">Data e horário</label>
        <input id="agenda-data" type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} required />
      </div>
      {lessonRoom && <p className="muted" style={{ margin: 0, fontSize: 13 }}>A aula usa a sala do Meet de {lessonTeacher?.name}.</p>}
      {(() => {
        const missing = !makeupOf && !studentId
          ? "Escolha o aluno para liberar o agendamento."
          : !lessonRoom
            ? (lessonTeacherId === me ? "Cadastre sua sala do Meet (no alto da página) para liberar o agendamento." : `${lessonTeacher?.name ?? "Este professor"} ainda não cadastrou a sala do Meet.`)
            : !startsAt
              ? "Escolha a data e o horário."
              : "";
        return missing ? <p className="muted" style={{ margin: 0, fontSize: 13 }}>{missing}</p> : null;
      })()}
      <button className="btn gold" style={{ justifySelf: "start", minWidth: 180 }} disabled={busy || (!makeupOf && !studentId) || !lessonRoom || !startsAt}>
        {busy ? "Agendando…" : "Agendar aula"}
      </button>
    </form>

    {liviaQueue.length > 0 && <>
      <h3>Para a Livia decidir</h3>
      {liviaQueue.map((s) => renderSession(s, recent, false))}
    </>}

    <h3>Aulas sem registro (passadas)</h3>
    {pending.length === 0 && <p className="muted">Nenhuma aula passada sem registro.</p>}
    {pending.map((s) => renderSession(s, recent, true))}

    {openSession && (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Detalhes da aula"
        onClick={() => setOpenId(null)}
        style={{ position: "fixed", inset: 0, background: "rgba(15, 23, 42, 0.45)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
      >
        <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: 560, maxHeight: "90vh", overflowY: "auto" }}>
          <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
            <button type="button" className="btn light" onClick={() => setOpenId(null)}>Fechar</button>
          </div>
          {renderSession(openSession, calendar, true)}
        </div>
      </div>
    )}
  </div>;
}
