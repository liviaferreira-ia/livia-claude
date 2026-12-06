-- Central School: agenda de aulas ao vivo (Google Meet) e registro do que aconteceu.
-- Executar no SQL Editor do projeto antes do deploy.
-- Acesso só pelo servidor (service role via rotas /api/professor/agenda), sem policy para anon/authenticated.
begin;

create table if not exists public.class_sessions (
  id                    uuid primary key default gen_random_uuid(),
  teacher_id            uuid not null references auth.users(id) on delete restrict,
  student_id            uuid not null references auth.users(id) on delete cascade,
  starts_at             timestamptz not null,
  meet_url              text not null check (meet_url like 'https://meet.google.com/%'),
  makeup_of             uuid references public.class_sessions(id) on delete set null,
  outcome               text check (outcome in ('given', 'student_sick', 'teacher_absent', 'other')),
  outcome_note          text,
  makeup_required       boolean,
  needs_livia_decision  boolean not null default false,
  recorded_at           timestamptz,
  recorded_by           uuid references auth.users(id) on delete set null,
  created_at            timestamptz not null default now(),
  -- registro e data do registro andam juntos
  check ((outcome is null) = (recorded_at is null)),
  -- "outro motivo" exige explicação e vai para a Livia
  check (outcome <> 'other' or length(btrim(coalesce(outcome_note, ''))) > 0),
  check (outcome is null or outcome = 'other' or needs_livia_decision = false),
  check (makeup_of is null or makeup_of <> id)
);

create index if not exists class_sessions_teacher_idx on public.class_sessions (teacher_id, starts_at);
create index if not exists class_sessions_student_idx on public.class_sessions (student_id, starts_at);
create index if not exists class_sessions_pending_idx on public.class_sessions (starts_at) where recorded_at is null;

alter table public.class_sessions enable row level security;
revoke all on public.class_sessions from anon, authenticated;

commit;
