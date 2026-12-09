import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { secureCompare } from "@/lib/secure-compare";
import { appSecretContext, isSealed, sealSecret, tokenContext } from "@/lib/secret-box";
import { GoogleError, accessTokenFor } from "@/lib/google-meet-server";

// Cifra, dentro do próprio servidor, os segredos que ainda estão sem criptografia no banco
// (autorizações do Google guardadas antes da criptografia e a chave do cliente OAuth).
// Pode rodar quantas vezes quiser: o que já está cifrado fica como está.
// Chamada só com o segredo de cron no cabeçalho x-cron-secret.
// ?verificar=1: depois de cifrar, abre cada autorização e pede ao Google um acesso novo
// (só leitura, não muda nada), para provar que a conexão continua funcionando.
export async function GET(request: Request) {
  const secret = request.headers.get("x-cron-secret");
  if (!process.env.CRON_SECRET || !secret || !secureCompare(secret, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  let tokens = 0;
  let appSecrets = 0;

  try {
    const { data: rows, error } = await admin.from("teacher_google_connections").select("teacher_id, refresh_token");
    if (error) throw new Error("leitura das autorizações");
    for (const row of rows ?? []) {
      if (isSealed(row.refresh_token)) continue;
      const { error: upd } = await admin
        .from("teacher_google_connections")
        .update({ refresh_token: sealSecret(row.refresh_token, tokenContext(row.teacher_id)) })
        .eq("teacher_id", row.teacher_id)
        .eq("refresh_token", row.refresh_token);
      if (upd) throw new Error("gravação das autorizações");
      tokens++;
    }

    const { data: secrets, error: err2 } = await admin.from("app_secrets").select("key, value").eq("key", "google_oauth_client_secret");
    if (err2) throw new Error("leitura das credenciais");
    for (const row of secrets ?? []) {
      if (isSealed(row.value)) continue;
      const { error: upd } = await admin
        .from("app_secrets")
        .update({ value: sealSecret(row.value, appSecretContext(row.key)), updated_at: new Date().toISOString() })
        .eq("key", row.key)
        .eq("value", row.value);
      if (upd) throw new Error("gravação das credenciais");
      appSecrets++;
    }
  } catch (err) {
    return NextResponse.json({ ok: false, message: err instanceof Error ? err.message : "erro" }, { status: 500 });
  }

  const checks: { teacherId: string; ok: boolean; message?: string }[] = [];
  if (new URL(request.url).searchParams.get("verificar") === "1") {
    const { data: rows } = await admin.from("teacher_google_connections").select("teacher_id, refresh_token");
    for (const row of rows ?? []) {
      try {
        await accessTokenFor(row.refresh_token, row.teacher_id);
        checks.push({ teacherId: row.teacher_id, ok: true });
      } catch (err) {
        checks.push({ teacherId: row.teacher_id, ok: false, message: err instanceof GoogleError ? err.message : "não abriu" });
      }
    }
  }

  return NextResponse.json({ ok: true, tokens, appSecrets, checks });
}
