import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireStaff } from "@/lib/staff-server";
import { SITE_URL } from "@/lib/site";
import { GOOGLE_REDIRECT_URI, GOOGLE_SCOPES, GoogleError, googleClient, revokeToken } from "@/lib/google-meet-server";
import { openSecret, tokenContext } from "@/lib/secret-box";

const STATE_COOKIE = "cs_google_state"; // o callback usa o mesmo nome

// Leva o professor para a tela de autorização do Google (somente leitura do Meet).
export async function GET() {
  const session = await requireStaff();
  if (session.error) return NextResponse.redirect(`${SITE_URL}/login`);

  let clientId: string;
  try {
    ({ clientId } = await googleClient());
  } catch (err) {
    const motivo = err instanceof GoogleError ? err.message : "Erro ao preparar a conexão.";
    return NextResponse.redirect(`${SITE_URL}/professor/agenda?google=erro&motivo=${encodeURIComponent(motivo)}`);
  }

  // state amarrado a esta pessoa: o callback só aceita se voltar o mesmo valor, para o mesmo usuário.
  const state = randomBytes(24).toString("hex");
  const url = "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
    client_id: clientId,
    redirect_uri: GOOGLE_REDIRECT_URI,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });

  const response = NextResponse.redirect(url);
  response.cookies.set(STATE_COOKIE, `${state}.${session.user.id}`, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/api/professor/google",
    maxAge: 600,
  });
  return response;
}

// Desconecta: revoga a autorização no Google e apaga o token guardado.
// ?apagarDados=1: também apaga o que veio do Google Agenda deste professor. Aula ainda não
// registrada é apagada; aula já registrada pela escola fica (é registro da escola), só perde
// a ligação com o evento do Google. Vínculos "título do evento → aluno" são apagados.
export async function DELETE(request: Request) {
  const session = await requireStaff();
  if (session.error) return session.error;
  const teacherId = session.user.id;
  const wipe = new URL(request.url).searchParams.get("apagarDados") === "1";

  const admin = createAdminClient();
  const { data } = await admin.from("teacher_google_connections").select("refresh_token").eq("teacher_id", teacherId).maybeSingle();
  if (data?.refresh_token) {
    try {
      await revokeToken(openSecret(data.refresh_token, tokenContext(teacherId)));
    } catch {
      // Sem a chave não dá para avisar o Google; o token guardado é apagado mesmo assim.
    }
  }
  const { error } = await admin.from("teacher_google_connections").delete().eq("teacher_id", teacherId);
  if (error) return NextResponse.json({ error: "Não foi possível desconectar." }, { status: 500 });
  if (!wipe) return NextResponse.json({ disconnected: true });

  const removed = await admin
    .from("class_sessions")
    .delete()
    .eq("teacher_id", teacherId)
    .not("google_event_id", "is", null)
    .is("recorded_at", null)
    .select("id");
  const kept = await admin
    .from("class_sessions")
    .update({ google_event_id: null })
    .eq("teacher_id", teacherId)
    .not("google_event_id", "is", null)
    .select("id");
  const links = await admin.from("google_calendar_students").delete().eq("teacher_id", teacherId).select("title_key");
  if (removed.error || kept.error || links.error) {
    return NextResponse.json({ disconnected: true, error: "Desconectado, mas não foi possível apagar tudo o que veio do Google. Tente de novo." }, { status: 500 });
  }
  return NextResponse.json({
    disconnected: true,
    deletedClasses: removed.data?.length ?? 0,
    keptRecordedClasses: kept.data?.length ?? 0,
    deletedLinks: links.data?.length ?? 0,
  });
}
