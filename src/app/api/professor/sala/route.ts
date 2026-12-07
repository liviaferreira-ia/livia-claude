import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireStaff } from "@/lib/staff-server";

// Link de sala do Meet: https://meet.google.com/abc-defg-hij (aceita parâmetros depois, ex.: ?authuser=0).
const MEET_ROOM = /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}(?:[/?#].*)?$/i;

// Salva a sala fixa do Meet de quem está logado. As próximas aulas ainda não registradas
// desse professor passam a usar o link novo, menos as que vieram do Google Agenda
// (cada uma tem o link do próprio evento, que é o que o aluno já usa).
export async function PUT(request: Request) {
  const session = await requireStaff();
  if (session.error) return session.error;

  const body = await request.json().catch(() => null);
  const meetUrl = String(body?.meetUrl ?? "").trim();
  if (!MEET_ROOM.test(meetUrl)) {
    return NextResponse.json({ error: "Cole o link da sala do Meet, no formato https://meet.google.com/abc-defg-hij." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("teacher_meet_rooms")
    .upsert({ teacher_id: session.user.id, meet_url: meetUrl, updated_at: new Date().toISOString() });
  if (error) return NextResponse.json({ error: "Não foi possível salvar a sala." }, { status: 500 });

  const { data: updated, error: updateError } = await admin
    .from("class_sessions")
    .update({ meet_url: meetUrl })
    .eq("teacher_id", session.user.id)
    .is("google_event_id", null)
    .is("recorded_at", null)
    .is("cancelled_at", null)
    .gte("starts_at", new Date().toISOString())
    .select("id");
  if (updateError) return NextResponse.json({ error: "Sala salva, mas as próximas aulas não foram atualizadas." }, { status: 500 });

  return NextResponse.json({ meetUrl, updatedSessions: updated?.length ?? 0 });
}
