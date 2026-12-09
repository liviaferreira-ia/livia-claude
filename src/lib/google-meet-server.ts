import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { SITE_URL } from "@/lib/site";
import { appSecretContext, openSecret, tokenContext } from "@/lib/secret-box";

// Integração com o Google Meet (somente leitura) para saber se a aula aconteceu,
// quem entrou e quanto tempo ficou. Usa a autorização do dono da sala do Meet.

export const GOOGLE_REDIRECT_URI = `${SITE_URL}/api/professor/google/callback`;
export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/meetings.space.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
];
export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events.readonly";
const MEET_API = "https://meet.googleapis.com/v2";

export class GoogleError extends Error {
  constructor(message: string, readonly stage: string, readonly status?: number) {
    super(message);
  }
}

/** client_id/client_secret: variável de ambiente, ou a tabela app_secrets (preenchida direto no banco). */
export async function googleClient() {
  let clientId = process.env.GOOGLE_OAUTH_CLIENT_ID ?? "";
  let clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET ?? "";
  if (!clientId || !clientSecret) {
    const { data } = await createAdminClient()
      .from("app_secrets")
      .select("key, value")
      .in("key", ["google_oauth_client_id", "google_oauth_client_secret"]);
    const map = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
    clientId ||= map.google_oauth_client_id ?? "";
    clientSecret ||= map.google_oauth_client_secret
      ? openSecret(map.google_oauth_client_secret, appSecretContext("google_oauth_client_secret"))
      : "";
  }
  if (!clientId || !clientSecret) throw new GoogleError("A credencial do Google ainda não foi cadastrada na plataforma.", "config");
  return { clientId, clientSecret };
}

async function tokenRequest(params: Record<string, string>) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const expired = body.error === "invalid_grant";
    throw new GoogleError(
      expired
        ? "A autorização do Google venceu ou foi retirada (no modo de teste do Google ela dura 7 dias). Conecte de novo."
        : `O Google recusou: ${body.error ?? res.status} ${body.error_description ?? ""}`.trim(),
      expired ? "token_vencido" : "token",
      res.status,
    );
  }
  return body as { access_token: string; refresh_token?: string; id_token?: string; scope?: string };
}

export async function exchangeCode(code: string) {
  const { clientId, clientSecret } = await googleClient();
  return tokenRequest({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: GOOGLE_REDIRECT_URI, grant_type: "authorization_code" });
}

/** Autorização guardada no banco (cifrada) de um professor → access token de curta duração. */
export async function accessTokenFor(storedRefreshToken: string, teacherId: string) {
  const { clientId, clientSecret } = await googleClient();
  const refreshToken = openSecret(storedRefreshToken, tokenContext(teacherId));
  const tok = await tokenRequest({ refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret, grant_type: "refresh_token" });
  return tok.access_token;
}

/** E-mail da conta Google, lido do id_token que veio direto do Google na troca do código. */
export function emailFromIdToken(idToken?: string) {
  if (!idToken) return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8"));
    return typeof payload.email === "string" ? payload.email : null;
  } catch {
    return null;
  }
}

export async function revokeToken(token: string) {
  await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: "POST" }).catch(() => null);
}

async function meet<T>(accessToken: string, path: string, stage: string): Promise<T> {
  const res = await fetch(`${MEET_API}/${path}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new GoogleError(`${res.status} ${body.error?.status ?? ""}: ${body.error?.message ?? "sem mensagem do Google"}`.trim(), stage, res.status);
  }
  return body as T;
}

async function listAll<T>(accessToken: string, path: string, key: string, stage: string, max = 200): Promise<T[]> {
  const items: T[] = [];
  let pageToken = "";
  do {
    const sep = path.includes("?") ? "&" : "?";
    const page = await meet<Record<string, unknown>>(accessToken, `${path}${sep}pageSize=100${pageToken ? `&pageToken=${pageToken}` : ""}`, stage);
    items.push(...((page[key] as T[] | undefined) ?? []));
    pageToken = (page.nextPageToken as string | undefined) ?? "";
  } while (pageToken && items.length < max);
  return items;
}

type Participant = {
  name: string;
  earliestStartTime?: string;
  latestEndTime?: string;
  signedinUser?: { user?: string; displayName?: string };
  anonymousUser?: { displayName?: string };
  phoneUser?: { displayName?: string };
};
type Session = { startTime?: string; endTime?: string };
type ConferenceRecord = { name: string; startTime?: string; endTime?: string };

const minutesBetween = (a?: string, b?: string) => (a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 6000) / 10 : null);

/**
 * Minutos em que a pessoa esteve na reunião: junta os períodos que se sobrepõem.
 * Somar as sessões contava em dobro quem entrou por dois aparelhos ao mesmo tempo
 * (ex.: 88,6 min numa reunião de 46,5 min, visto em 07/12/2026).
 */
export function presentMinutes(sessions: { startTime?: string; endTime?: string }[]) {
  const spans = sessions
    .filter((s) => s.startTime && s.endTime)
    .map((s) => [Date.parse(s.startTime as string), Date.parse(s.endTime as string)] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let start = -1;
  let end = -1;
  for (const [s, e] of spans) {
    if (end < 0) { start = s; end = e; }
    else if (s <= end) end = Math.max(end, e);
    else { total += end - start; start = s; end = e; }
  }
  if (end >= 0) total += end - start;
  return Math.round(total / 6000) / 10;
}

export type CalendarEvent = {
  id: string;
  summary: string;
  start: string;
  end: string;
  recurring: boolean;
  attendees: { email: string; name: string | null; organizer: boolean; self: boolean }[];
  meetUrl: string | null;
};

/** Eventos com horário (não os de dia inteiro) da agenda principal, já com as repetições abertas. */
export async function listCalendarEvents(accessToken: string, timeMin: string, timeMax: string, max = 500): Promise<CalendarEvent[]> {
  const out: CalendarEvent[] = [];
  let pageToken = "";
  do {
    const params = new URLSearchParams({ singleEvents: "true", orderBy: "startTime", timeMin, timeMax, maxResults: "250" });
    if (pageToken) params.set("pageToken", pageToken);
    const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`, { headers: { Authorization: `Bearer ${accessToken}` } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new GoogleError(`${res.status} ${body.error?.status ?? ""}: ${body.error?.message ?? "sem mensagem do Google"}`.trim(), "agenda", res.status);
    for (const e of body.items ?? []) {
      if (e.status === "cancelled" || !e.start?.dateTime || !e.end?.dateTime) continue;
      const text = `${e.location ?? ""} ${e.description ?? ""}`;
      const meetUrl = e.hangoutLink ?? e.conferenceData?.entryPoints?.find((p: { entryPointType?: string; uri?: string }) => p.entryPointType === "video")?.uri
        ?? text.match(/https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}/i)?.[0] ?? null;
      out.push({
        id: e.id,
        summary: e.summary ?? "(sem título)",
        start: e.start.dateTime,
        end: e.end.dateTime,
        recurring: Boolean(e.recurringEventId),
        attendees: (e.attendees ?? []).map((a: { email?: string; displayName?: string; organizer?: boolean; self?: boolean }) => ({
          email: (a.email ?? "").toLowerCase(), name: a.displayName ?? null, organizer: Boolean(a.organizer), self: Boolean(a.self),
        })),
        meetUrl,
      });
    }
    pageToken = body.nextPageToken ?? "";
  } while (pageToken && out.length < max);
  return out;
}

export function meetingCodeFrom(url: string) {
  return url.match(/meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3})/i)?.[1]?.toLowerCase() ?? null;
}

/** Relatório das últimas reuniões da sala: início, fim, duração e cada participante com entrada, saída e minutos. */
export async function attendanceReport(accessToken: string, meetingCode: string, limit = 10) {
  const space = await meet<{ name: string }>(accessToken, `spaces/${meetingCode}`, "sala");
  const filter = encodeURIComponent(`space.meeting_code = "${meetingCode}"`);
  const records = (await listAll<ConferenceRecord>(accessToken, `conferenceRecords?filter=${filter}`, "conferenceRecords", "reunioes", limit)).slice(0, limit);

  const meetings = [];
  for (const record of records) {
    const participants = await listAll<Participant>(accessToken, `${record.name}/participants`, "participants", "participantes");
    const people = [];
    for (const p of participants) {
      const sessions = await listAll<Session>(accessToken, `${p.name}/participantSessions`, "participantSessions", "sessoes");
      const minutes = presentMinutes(sessions);
      people.push({
        name: p.signedinUser?.displayName ?? p.anonymousUser?.displayName ?? p.phoneUser?.displayName ?? "(sem nome)",
        kind: p.signedinUser ? "conta Google" : p.anonymousUser ? "sem login" : p.phoneUser ? "telefone" : "desconhecido",
        joinedAt: p.earliestStartTime ?? null,
        leftAt: p.latestEndTime ?? null,
        minutes,
        sessions: sessions.length,
      });
    }
    meetings.push({
      startedAt: record.startTime ?? null,
      endedAt: record.endTime ?? null,
      minutes: minutesBetween(record.startTime, record.endTime),
      people,
    });
  }
  return { space: space.name, meetings };
}
