import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireStaff } from "@/lib/staff-server";
import { SITE_URL } from "@/lib/site";
import { GoogleError, emailFromIdToken, exchangeCode } from "@/lib/google-meet-server";
import { sealSecret, tokenContext } from "@/lib/secret-box";

const STATE_COOKIE = "cs_google_state";

function back(result: "conectado" | "erro", motivo?: string) {
  const url = `${SITE_URL}/professor/agenda?google=${result}${motivo ? `&motivo=${encodeURIComponent(motivo)}` : ""}`;
  const response = NextResponse.redirect(url);
  response.cookies.set(STATE_COOKIE, "", { httpOnly: true, secure: true, sameSite: "lax", path: "/api/professor/google", maxAge: 0 });
  return response;
}

// O Google devolve o professor para cá depois da autorização.
export async function GET(request: Request) {
  const session = await requireStaff();
  if (session.error) return NextResponse.redirect(`${SITE_URL}/login`);

  const params = new URL(request.url).searchParams;
  if (params.get("error")) return back("erro", params.get("error") === "access_denied" ? "A autorização foi recusada na tela do Google." : `Google: ${params.get("error")}`);

  const saved = (await cookies()).get(STATE_COOKIE)?.value ?? "";
  const [state, userId] = saved.split(".");
  if (!state || state !== params.get("state") || userId !== session.user.id) {
    return back("erro", "A conexão expirou ou veio de outra sessão. Clique em Conectar de novo.");
  }

  const code = params.get("code");
  if (!code) return back("erro", "O Google não devolveu o código de autorização.");

  try {
    const tok = await exchangeCode(code);
    if (!tok.refresh_token) return back("erro", "O Google não devolveu a autorização permanente. Clique em Conectar de novo.");
    if (!tok.scope?.includes("meetings.space.readonly")) {
      return back("erro", "A permissão de leitura do Meet não foi marcada na tela do Google. Conecte de novo e marque a caixa do Meet.");
    }
    const { error } = await createAdminClient().from("teacher_google_connections").upsert({
      teacher_id: session.user.id,
      google_email: emailFromIdToken(tok.id_token),
      refresh_token: sealSecret(tok.refresh_token, tokenContext(session.user.id)),
      scope: tok.scope,
      connected_at: new Date().toISOString(),
    });
    if (error) return back("erro", "Não foi possível guardar a autorização.");
    return back("conectado");
  } catch (err) {
    return back("erro", err instanceof GoogleError ? err.message : "Erro inesperado ao falar com o Google.");
  }
}
