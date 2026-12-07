"use client";

import { useEffect, useMemo, useState } from "react";

export type CalendarItem = {
  id: string;
  starts_at: string;
  label: string;
  tone: "pending" | "done" | "bad" | "att";
};

const WEEK = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const TONE: Record<CalendarItem["tone"], { bg: string; fg: string }> = {
  pending: { bg: "#e4ecf7", fg: "#1f3b63" },
  done: { bg: "#dff3e4", fg: "#1d6b35" },
  bad: { bg: "#fbe3e3", fg: "#9b1c1c" },
  att: { bg: "#fdf0d5", fg: "#8a5a00" },
};

const pad = (n: number) => String(n).padStart(2, "0");

/** Chave de dia no fuso do navegador, formato AAAA-MM-DD. */
export function dayKey(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Calendário mensal estilo Google Agenda. Mostra as aulas em cada dia e avisa
 * o pai quando o mês visível muda, para ele buscar as aulas desse período.
 */
export function AgendaCalendar({
  items,
  selected,
  onSelect,
  onRangeChange,
  onOpenItem,
}: {
  items: CalendarItem[];
  selected: string;
  onSelect: (key: string) => void;
  onRangeChange: (fromIso: string, toIso: string) => void;
  /** Clique numa aula. Sem esta função, o clique na aula só seleciona o dia. */
  onOpenItem?: (id: string) => void;
}) {
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  // Busca com folga de uma semana antes e depois do mês, para os dias de borda.
  useEffect(() => {
    const from = new Date(cursor.getFullYear(), cursor.getMonth(), 1 - 7);
    const to = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 7);
    onRangeChange(from.toISOString(), to.toISOString());
  }, [cursor, onRangeChange]);

  const cells = useMemo(() => {
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const offset = (first.getDay() + 6) % 7; // semana começa na segunda
    const daysInMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
    const list: (Date | null)[] = [];
    for (let i = 0; i < offset; i++) list.push(null);
    for (let d = 1; d <= daysInMonth; d++) list.push(new Date(cursor.getFullYear(), cursor.getMonth(), d));
    while (list.length % 7 !== 0) list.push(null);
    return list;
  }, [cursor]);

  const byDay = useMemo(() => {
    const map: Record<string, CalendarItem[]> = {};
    for (const item of items) {
      const key = dayKey(new Date(item.starts_at));
      (map[key] ??= []).push(item);
    }
    for (const key of Object.keys(map)) map[key].sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    return map;
  }, [items]);

  const today = dayKey(new Date());

  return (
    <div style={{ background: "#fff", borderRadius: 14, padding: 16, border: "1px solid #e6e1d8" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
        <b style={{ textTransform: "capitalize", fontSize: 18 }}>{MONTHS[cursor.getMonth()]} de {cursor.getFullYear()}</b>
        <div style={{ display: "flex", gap: 6 }}>
          <button className="btn ghost" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))} aria-label="Mês anterior">‹</button>
          <button className="btn light" onClick={() => { const n = new Date(); setCursor(new Date(n.getFullYear(), n.getMonth(), 1)); onSelect(today); }}>Hoje</button>
          <button className="btn ghost" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))} aria-label="Próximo mês">›</button>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4 }}>
        {WEEK.map((w) => <div key={w} style={{ fontSize: 12, color: "#777", textAlign: "center", padding: 4 }}>{w}</div>)}
        {cells.map((date, i) => {
          if (!date) return <div key={`e${i}`} />;
          const key = dayKey(date);
          const list = byDay[key] ?? [];
          const isSelected = key === selected;
          // A célula é um div clicável (e não <button>) porque cada aula dentro dela é um botão próprio.
          return (
            <div
              key={key}
              role="button"
              tabIndex={0}
              aria-label={`Dia ${date.getDate()}`}
              onClick={() => onSelect(key)}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(key); } }}
              style={{
                minHeight: 92,
                textAlign: "left",
                padding: 6,
                borderRadius: 10,
                border: isSelected ? "2px solid #8b1e3f" : "1px solid #eee6dc",
                background: key === today ? "#fbf7f1" : "#fff",
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                gap: 3,
                overflow: "hidden",
              }}
            >
              <span style={{ fontSize: 13, fontWeight: key === today ? 700 : 400 }}>{date.getDate()}</span>
              {list.slice(0, 3).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  title="Ver aula"
                  onClick={(e) => { e.stopPropagation(); onSelect(key); onOpenItem?.(item.id); }}
                  style={{ display: "block", width: "100%", textAlign: "left", cursor: "pointer", fontSize: 11, borderRadius: 6, padding: "2px 4px", background: TONE[item.tone].bg, color: TONE[item.tone].fg, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
                >
                  {new Date(item.starts_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} {item.label}
                </button>
              ))}
              {list.length > 3 && <span style={{ fontSize: 11, color: "#777" }}>+{list.length - 3} mais</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
