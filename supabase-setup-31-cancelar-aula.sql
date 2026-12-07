-- Central School: cancelamento de aula ao vivo.
-- Aula cancelada não é apagada: sai da agenda (professor e aluno), mas fica no histórico
-- com quem cancelou, quando e o motivo.
begin;

alter table public.class_sessions
  add column if not exists cancelled_at  timestamptz,
  add column if not exists cancelled_by  uuid references auth.users(id) on delete set null,
  add column if not exists cancel_reason text;

-- aula registrada (dada/falta) não pode ser cancelada, e vice-versa
alter table public.class_sessions drop constraint if exists class_sessions_cancel_not_recorded;
alter table public.class_sessions
  add constraint class_sessions_cancel_not_recorded check (cancelled_at is null or recorded_at is null);

create index if not exists class_sessions_active_idx on public.class_sessions (starts_at) where cancelled_at is null;

commit;
