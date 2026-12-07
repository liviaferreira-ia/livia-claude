-- Central School: conexão com o Google Meet para ler presença e duração das aulas.
-- Acesso só pelo servidor (service role); nenhuma policy para anon/authenticated.
begin;

-- Credenciais da plataforma (ex.: client_id/client_secret do OAuth do Google).
-- Preenchidas pela equipe técnica direto no banco; nunca vão para o código nem para o navegador.
create table if not exists public.app_secrets (
  key         text primary key,
  value       text not null,
  updated_at  timestamptz not null default now()
);

-- Autorização do Google de cada professor (dono da sala do Meet).
create table if not exists public.teacher_google_connections (
  teacher_id     uuid primary key references auth.users(id) on delete cascade,
  google_email   text,
  refresh_token  text not null,
  scope          text not null,
  connected_at   timestamptz not null default now()
);

alter table public.app_secrets enable row level security;
alter table public.teacher_google_connections enable row level security;
revoke all on public.app_secrets, public.teacher_google_connections from anon, authenticated;

commit;
