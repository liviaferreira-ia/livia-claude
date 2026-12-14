-- Central School: diário da aula.
-- Resumo curto, escrito pelo professor, de como foi a aula (o que trabalhou, como o aluno foi,
-- o que fica para a próxima). Só a equipe vê: a rota do aluno não lê estas colunas.
-- Só aceito em aula registrada como "aula dada".
begin;

alter table public.class_sessions
  add column if not exists diary            text,
  add column if not exists diary_updated_at timestamptz,
  add column if not exists diary_by         uuid references auth.users(id) on delete set null;

alter table public.class_sessions drop constraint if exists class_sessions_diary_given;
alter table public.class_sessions
  add constraint class_sessions_diary_given check (diary is null or outcome = 'given');

alter table public.class_sessions drop constraint if exists class_sessions_diary_length;
alter table public.class_sessions
  add constraint class_sessions_diary_length check (diary is null or length(diary) <= 4000);

commit;
