import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireStaff } from "@/lib/staff-server";
import { GoogleError, accessTokenFor, attendanceReport, meetingCodeFrom } from "@/lib/google-meet-server";

// Teste de viabilidade: busca no Google Meet as últimas reuniões da sala fixa do professor logado,
// com quem entrou, quando saiu e quantos minutos ficou. Só lê; não grava nada.
export async function GET() {
  const session = await requireStaff();
  if (session.error) return session.error;

  const admin = createAdminClient();
  const [connection, room] = await Promise.all([
    admin.from("teacher_google_connections").select("refresh_token, google_email").eq("teacher_id", session.user.id).maybeSingle(),
    admin.from("teacher_meet_rooms").select("meet_url").eq("teacher_id", session.user.id).maybeSingle(),
  ]);
  if (!connection.data) return NextResponse.json({ ok: false, stage: "conexao", message: "Conecte o Google Meet primeiro." });
  const meetingCode = room.data?.meet_url ? meetingCodeFrom(room.data.meet_url) : null;
  if (!meetingCode) return NextResponse.json({ ok: false, stage: "sala", message: "Cadastre a sala do Meet primeiro." });

  try {
    const token = await accessTokenFor(connection.data.refresh_token, session.user.id);
    const report = await attendanceReport(token, meetingCode);
    return NextResponse.json({ ok: true, meetingCode, googleEmail: connection.data.google_email, ...report });
  } catch (err) {
    if (err instanceof GoogleError) {
      return NextResponse.json({ ok: false, stage: err.stage, status: err.status ?? null, message: err.message, meetingCode });
    }
    return NextResponse.json({ ok: false, stage: "desconhecido", message: "Erro inesperado ao consultar o Google." }, { status: 500 });
  }
}
