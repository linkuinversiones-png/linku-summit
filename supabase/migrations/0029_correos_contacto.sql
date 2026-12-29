-- =====================================================================
-- LINKU SUMMIT — Migración 0029
-- Correos masivos: textos editables de la plantilla (contacto del pie,
-- fecha y sede, mapa, nota legal, nombre del evento, cierre y "Responder a"
-- por defecto).
--  1. email_campaigns.template: copia JSON de esos textos tal como estaban
--     al crear la campaña (null = campaña vieja: valores fijos de antes).
--  2. Semilla en site_settings (clave private_*, solo admins) con los
--     valores que la plantilla traía fijos en el código.
-- Idempotente y no destructiva.
-- =====================================================================

alter table public.email_campaigns
  add column if not exists template jsonb;

comment on column public.email_campaigns.template is
  'Textos de la plantilla usados por esta campaña (contacto, fecha/sede, mapa, nota legal, evento). null = valores fijos anteriores.';

insert into public.site_settings (key, value) values (
  'private_email_template',
  jsonb_build_object(
    'contact_enabled', true,
    'contact_lead', '¿Tienes alguna duda? Escríbele a',
    'contact_name', 'Miguel Salazar',
    'contact_email', 'miguel.salazar@linku-ventures.co',
    'contact_phone', '+57 300 406 4006',
    'event_name', 'LinkU Capital Summit 2026',
    'event_date', '5 y 6 de octubre de 2026',
    'event_place', 'Country Club Ejecutivos, Medellín',
    'map_place', 'Country Club Ejecutivos · Avenida Las Palmas, Medellín',
    'map_google_url', 'https://maps.app.goo.gl/z2xN5hLDkDJvk2q78',
    'map_waze_url', 'https://ul.waze.com/ul?venue_id=186384446.1864106606.378239&overview=yes&utm_campaign=default&utm_source=waze_website&utm_medium=lm_share_location',
    'legal_line', 'Recibes este correo porque te registraste a LinkU Capital Summit 2026.',
    'closing_default', 'Nos vemos en Medellín.',
    'reply_to_default', 'miguel.salazar@linku-ventures.co'
  )
)
on conflict (key) do nothing;
