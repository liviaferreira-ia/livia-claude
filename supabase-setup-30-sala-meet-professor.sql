-- Central School: sala fixa do Google Meet de cada professor.
-- A agenda usa este link automaticamente em toda aula do professor (sem colar link a cada aula).
-- Acesso só pelo servidor (service role via /api/professor/sala e /api/professor/agenda).
begin;

create table if not exists public.teacher_meet_rooms (
  teacher_id  uuid primary key references auth.users(id) on delete cascade,
  meet_url    text not null check (meet_url like 'https://meet.google.com/%'),
  updated_at  timestamptz not null default now()
);

alter table public.teacher_meet_rooms enable row level security;
revoke all on public.teacher_meet_rooms from anon, authenticated;

commit;
