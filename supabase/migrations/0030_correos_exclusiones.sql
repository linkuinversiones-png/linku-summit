-- =====================================================================
-- LINKU SUMMIT — Migración 0030
-- Correos masivos: lista de exclusión. Personas (por correo) que NO deben
-- recibir ningún envío masivo, aunque tengan una orden pagada. Se gestiona
-- desde Admin → Correos (sección "Excluir personas") y se aplica al crear
-- cada campaña, en el servidor. Las pruebas a personas específicas (elección
-- explícita del admin) no la aplican.
-- Idempotente y no destructiva.
-- =====================================================================

create table if not exists public.email_exclusions (
  -- Siempre en minúsculas (la audiencia también se agrupa así).
  email text primary key check (email = lower(email) and email <> ''),
  name text,
  note text,
  created_at timestamptz not null default now(),
  created_by_email text
);

comment on table public.email_exclusions is
  'Correos excluidos de los envíos masivos (Admin → Correos). Solo admins.';

alter table public.email_exclusions enable row level security;

drop policy if exists "Admins select email_exclusions" on public.email_exclusions;
create policy "Admins select email_exclusions"
  on public.email_exclusions for select using ((select public.is_admin()));

drop policy if exists "Admins insert email_exclusions" on public.email_exclusions;
create policy "Admins insert email_exclusions"
  on public.email_exclusions for insert with check ((select public.is_admin()));

drop policy if exists "Admins delete email_exclusions" on public.email_exclusions;
create policy "Admins delete email_exclusions"
  on public.email_exclusions for delete using ((select public.is_admin()));
