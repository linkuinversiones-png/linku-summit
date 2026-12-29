import { createClient } from '@/lib/supabase/server';
import type { Locale } from '@/lib/i18n/config';
import {
  EMAIL_TEMPLATE_DEFAULTS,
  EMAIL_TEMPLATE_SETTINGS_KEY,
  normalizeTemplateSettings,
  type EmailTemplateSettings
} from '@/lib/email/template-settings';

/**
 * Textos editables de la plantilla de correos masivos (fila privada, solo
 * admins). Si no hay fila o falla la lectura, devuelve los valores fijos de
 * antes para que Admin → Correos siga funcionando.
 */
export async function getEmailTemplateSettingsAsAdmin(): Promise<{
  value: EmailTemplateSettings;
  updated_at: string | null;
  saved: boolean;
}> {
  try {
    const supabase = await createClient();
    const { data } = await supabase
      .from('site_settings')
      .select('value, updated_at')
      .eq('key', EMAIL_TEMPLATE_SETTINGS_KEY)
      .maybeSingle();
    if (!data) return { value: { ...EMAIL_TEMPLATE_DEFAULTS }, updated_at: null, saved: false };
    return {
      value: normalizeTemplateSettings(data.value),
      updated_at: data.updated_at ?? null,
      saved: true
    };
  } catch {
    return { value: { ...EMAIL_TEMPLATE_DEFAULTS }, updated_at: null, saved: false };
  }
}

/**
 * Ajustes del sitio (tabla site_settings, clave → JSON). Lectura pública
 * (excepto las keys `private_*`, que solo leen admins; migración 0022),
 * escritura solo admin desde /admin/settings.
 */

export type MeetingsSettings = {
  enabled: boolean;
  url: string;
  /** Slugs de entrada que ven la tarjeta de citas (p. ej. solo smart-access). */
  tiers: string[];
  title_es: string;
  title_en: string;
  desc_es: string;
  desc_en: string;
  cta_es: string;
  cta_en: string;
  note_es: string;
  note_en: string;
};

export const MEETINGS_DEFAULTS: MeetingsSettings = {
  enabled: false,
  url: '',
  tiers: ['smart-access'],
  title_es: 'Agenda tus citas 1:1',
  title_en: 'Book your 1:1 meetings',
  desc_es:
    'Reuniones de 20 minutos con inversionistas, gestores y founders, coordinadas antes del summit.',
  desc_en:
    '20-minute meetings with investors, managers and founders, arranged before the summit.',
  cta_es: 'Abrir agenda de citas',
  cta_en: 'Open the meetings scheduler',
  note_es: 'La agenda se habilita más cerca del evento. Te avisaremos por correo.',
  note_en: 'The scheduler opens closer to the event. We will email you.'
};

export type MeetingsSettingsRow = {
  value: MeetingsSettings;
  updated_at: string | null;
  updated_by_email: string | null;
};

/** Ajustes de citas con los valores por defecto rellenando lo que falte. */
export async function getMeetingsSettings(): Promise<MeetingsSettingsRow> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('site_settings')
    .select('value, updated_at, updated_by_email')
    .eq('key', 'meetings')
    .maybeSingle();

  const raw = (data?.value ?? {}) as Partial<MeetingsSettings>;
  const tiers = Array.isArray(raw.tiers) ? raw.tiers : MEETINGS_DEFAULTS.tiers;
  return {
    value: { ...MEETINGS_DEFAULTS, ...raw, tiers },
    updated_at: data?.updated_at ?? null,
    updated_by_email: data?.updated_by_email ?? null
  };
}

/** Textos de la tarjeta de citas en un idioma, con caída al español. */
export function meetingsCopy(s: MeetingsSettings, locale: Locale) {
  const pick = (es: string, en: string) => (locale === 'en' ? en || es : es);
  return {
    title: pick(s.title_es, s.title_en),
    desc: pick(s.desc_es, s.desc_en),
    cta: pick(s.cta_es, s.cta_en),
    note: pick(s.note_es, s.note_en)
  };
}

/** Clave de ajustes privados (solo admins por RLS; ver migración 0022). */
export const MEETINGS_ACCESS_KEY = 'private_meetings_access';

/**
 * Clave compartida de la plataforma externa de citas, leída con la sesión del
 * admin (RLS). Devuelve '' si no hay clave o si la migración aún no está.
 */
export async function getMeetingsAccessPasswordAsAdmin(): Promise<string> {
  try {
    const supabase = await createClient();
    const { data } = await supabase
      .from('site_settings')
      .select('value')
      .eq('key', MEETINGS_ACCESS_KEY)
      .maybeSingle();
    const pw = (data?.value as { password?: unknown } | null)?.password;
    return typeof pw === 'string' ? pw : '';
  } catch {
    return '';
  }
}

/**
 * Clave compartida para mostrar en /me. Usa service role (la fila es privada).
 * LLAMAR SOLO en servidor y solo si el usuario tiene las citas habilitadas.
 * Si falla (sin service key, sin clave guardada) devuelve '' y no se muestra.
 */
export async function getMeetingsAccessPasswordForAttendee(): Promise<string> {
  try {
    const { createServiceClient } = await import('@/lib/supabase/service');
    const { data } = await createServiceClient()
      .from('site_settings')
      .select('value')
      .eq('key', MEETINGS_ACCESS_KEY)
      .maybeSingle();
    const pw = (data?.value as { password?: unknown } | null)?.password;
    return typeof pw === 'string' ? pw.trim() : '';
  } catch {
    return '';
  }
}
