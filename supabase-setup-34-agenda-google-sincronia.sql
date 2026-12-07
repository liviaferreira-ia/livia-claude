-- Central School: aulas trazidas do Google Agenda do professor.
-- 1) Aula pode existir só com o nome do aluno (aluno ainda sem cadastro na plataforma).
-- 2) Guarda o fim da aula (duração vem do Google Agenda).
-- 3) Vínculo "título do evento no Google" → aluno, decidido pela escola.
begin;

alter table public.class_sessions alter column student_id drop not null;
alter table public.class_sessions add column if not exists student_label text;
alter table public.class_sessions add column if not exists ends_at timestamptz;

alter table public.class_sessions drop constraint if exists class_sessions_student_or_label;
alter table public.class_sessions add constraint class_sessions_student_or_label
  check (student_id is not null or length(btrim(coalesce(student_label, ''))) > 0);

-- title_key = título do evento normalizado (sem acento, minúsculo, só letras/números/espaço).
-- student_id vazio + student_label = aluno ainda sem cadastro. ignored = evento com Meet que não é aula.
create table if not exists public.google_calendar_students (
  teacher_id    uuid not null references auth.users(id) on delete cascade,
  title_key     text not null,
  student_id    uuid references auth.users(id) on delete set null,
  student_label text,
  ignored       boolean not null default false,
  updated_at    timestamptz not null default now(),
  primary key (teacher_id, title_key)
);

alter table public.google_calendar_students enable row level security;
revoke all on public.google_calendar_students from anon, authenticated;

commit;
