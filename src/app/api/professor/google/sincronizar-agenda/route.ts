import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/staff-server";
import { GoogleError } from "@/lib/google-meet-server";
import { syncTeacherCalendar } from "@/lib/google-calendar-sync";

// Traz as aulas do Google Agenda de quem está logado (hoje até 90 dias à frente) e mantém igual.
export async function POST() {
  const session = await requireStaff();
  if (session.error) return session.error;

  try {
    const result = await syncTeacherCalendar(session.user.id, session.user.id);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof GoogleError) return NextResponse.json({ ok: false, stage: err.stage, status: err.status ?? null, message: err.message });
    return NextResponse.json({ ok: false, stage: "desconhecido", message: "Erro inesperado ao trazer a agenda." }, { status: 500 });
  }
}
