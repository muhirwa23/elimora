-- Algojua v5.1 Frontier (Phase A): additive template metadata + attempt flow. Zero new tables.
alter table problem_templates add column if not exists method_family text;
alter table problem_templates add column if not exists accepted_method_families text[] not null default '{}';
alter table problem_templates add column if not exists confusable_cluster text;
alter table problem_templates add column if not exists confusable_families text[] not null default '{}';
create index if not exists problem_templates_cluster_idx on problem_templates (confusable_cluster);

alter table problem_templates add column if not exists prerequisite_ids text[] not null default '{}';

alter table attempt_submissions add column if not exists flow text not null default 'practice';
alter table attempt_submissions drop constraint if exists attempt_submissions_flow_check;
alter table attempt_submissions add constraint attempt_submissions_flow_check
  check (flow in ('practice', 'mixed_gate', 'micro_repair', 'daily_cold'));
