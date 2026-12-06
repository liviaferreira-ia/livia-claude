"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AgendaCalendar, dayKey, type CalendarItem } from "@/components/AgendaCalendar";

type StudentSession = {
  id: string;
  starts_at: string;
  meet_url: string;
  outcome: "given" | "student_sick" | "teacher_absent" | "other" | null;
  makeup_of: string | null;
  makeup_required: boolean | null;
  recorded_at: string | null;
};

function statusOf(s: StudentSession): { text: string; tone: CalendarItem["tone"] } {
  if (s.makeup_of) return { text: "Aula de reposição", tone: "pending" };
  if (s.outcome === "given") return { text: "Aula realizada", tone: "done" };
  if (s.outcome === "student_sick") return { text: "Você faltou. Reposição será marcada.", tone: "att" };
  if (s.outcome === "teacher_absent") return { text: "A professora faltou. Reposição será marcada.", tone: "att" };
  if (s.outcome === "other") return { text: "Falta. A escola vai combinar a próxima aula.", tone: "bad" };
  return { text: "Aula agendada", tone: "pending" };
}

export default function MinhasAulasPage() {
  const [sessions, setSessions] = useState<StudentSession[]>([]);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState("");
  const [now, setNow] = useState(0);

  // Chamado pelo calendário ao trocar de mês. useCallback evita nova busca a cada render.
  const loadRange = useCallback(async (from: string, to: string) => {
    setNow(Date.now());
    const res = await fetch(`/api/aluno/agenda?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    const body = await res.json();
    if (!res.ok) return setError(body.error ?? "Não foi possível carregar suas aulas.");
    setError("");
    setSessions(body.sessions ?? []);
  }, []);

  // Dia inicial: hoje (definido depois da montagem, para não depender do relógio durante a renderização).
  useEffect(() => {
    const timer = window.setTimeout(() => setSelected(dayKey(new Date())), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const items: CalendarItem[] = useMemo(
    () => sessions.map((s) => ({ id: s.id, starts_at: s.starts_at, label: "Aula ao vivo", tone: statusOf(s).tone })),
    [sessions],
  );

  const dayList = useMemo(
    () => sessions.filter((s) => dayKey(new Date(s.starts_at)) === selected),
    [sessions, selected],
  );

  return <div className="view">
    <div className="eyebrow">Meu curso</div>
    <h1>Minhas aulas ao vivo</h1>
    <p className="muted">As aulas são marcadas pela escola. Entre pelo link do Meet no horário combinado.</p>
    {error && <p className="auth-msg err" style={{ maxWidth: "none" }}>{error}</p>}

    <div style={{ margin: "18px 0" }}>
      <AgendaCalendar items={items} selected={selected} onSelect={setSelected} onRangeChange={loadRange} />
    </div>

    {selected && <h3 style={{ textTransform: "capitalize" }}>{new Date(selected + "T12:00:00").toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" })}</h3>}
    {dayList.length === 0 && <p className="muted">Nenhuma aula neste dia.</p>}
    {dayList.map((s) => {
      const st = statusOf(s);
      const upcoming = Date.parse(s.starts_at) >= now - 3 * 36e5 && !s.recorded_at;
      return (
        <div key={s.id} className="card stat" style={{ marginBottom: 12, display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div>
            <b>{new Date(s.starts_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</b>
            <div className="muted" style={{ fontSize: 14 }}>{st.text}</div>
          </div>
          {upcoming && <a className="btn primary" href={s.meet_url} target="_blank" rel="noreferrer">Entrar no Meet</a>}
        </div>
      );
    })}
  </div>;
}
