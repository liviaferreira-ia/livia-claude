-- Central School: aulas importadas do Google Agenda do professor.
-- Guarda o id do evento do Google para não importar a mesma aula duas vezes.
begin;

alter table public.class_sessions add column if not exists google_event_id text;
create unique index if not exists class_sessions_google_event_idx
  on public.class_sessions (teacher_id, google_event_id) where google_event_id is not null;

commit;
