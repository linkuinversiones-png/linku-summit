/**
 * Textos editables de la plantilla de correos masivos (contacto del pie,
 * fecha y sede, mapa, nota legal, nombre del evento y cierre por defecto).
 *
 * - Los valores por defecto se guardan en site_settings (clave
 *   EMAIL_TEMPLATE_SETTINGS_KEY, solo admins) desde Admin → Correos.
 * - Cada campaña guarda su copia en email_campaigns.template (migración
 *   0029), así "Continuar envío" y "Reenviar" usan exactamente lo que se vio
 *   en la vista previa.
 *
 * Sin secretos ni imports de servidor: se importa desde componentes cliente.
 */

export const EMAIL_TEMPLATE_SETTINGS_KEY = 'private_email_template';

export type EmailTemplateSettings = {
  /** Mostrar el bloque "¿Tienes alguna duda?" del pie. */
  contact_enabled: boolean;
  /** Frase antes del nombre (p. ej. "¿Tienes alguna duda? Escríbele a"). */
  contact_lead: string;
  contact_name: string;
  contact_email: string;
  /** Celular / WhatsApp tal como se muestra (p. ej. "+57 300 000 0000"). */
  contact_phone: string;
  /** Nombre del evento: texto alternativo de los banners y encabezado del texto plano. */
  event_name: string;
  /** Fecha en la franja oscura del pie (p. ej. "5 y 6 de octubre de 2026"). */
  event_date: string;
  /** Sede en la franja oscura del pie (p. ej. "Country Club Ejecutivos, Medellín"). */
  event_place: string;
  /** Sección "Cómo llegar": lugar y enlaces. La imagen del mapa es fija (public/email/). */
  map_place: string;
  map_google_url: string;
  map_waze_url: string;
  /** Primera línea de la nota legal; la del NIT es fija. */
  legal_line: string;
  /** Cierre con el que arranca el campo "Frase de cierre". */
  closing_default: string;
  /** Correo con el que arranca "Responder a"; vacío = sin reply-to (responden al remitente). */
  reply_to_default: string;
};

/** Valores que la plantilla traía fijos en el código (campañas viejas los siguen usando). */
export const EMAIL_TEMPLATE_DEFAULTS: EmailTemplateSettings = {
  contact_enabled: true,
  contact_lead: '¿Tienes alguna duda? Escríbele a',
  contact_name: 'Miguel Salazar',
  contact_email: 'miguel.salazar@linku-ventures.co',
  contact_phone: '+57 300 406 4006',
  event_name: 'LinkU Capital Summit 2026',
  event_date: '5 y 6 de octubre de 2026',
  event_place: 'Country Club Ejecutivos, Medellín',
  map_place: 'Country Club Ejecutivos · Avenida Las Palmas, Medellín',
  map_google_url: 'https://maps.app.goo.gl/z2xN5hLDkDJvk2q78',
  map_waze_url:
    'https://ul.waze.com/ul?venue_id=186384446.1864106606.378239&overview=yes&utm_campaign=default&utm_source=waze_website&utm_medium=lm_share_location',
  legal_line: 'Recibes este correo porque te registraste a LinkU Capital Summit 2026.',
  closing_default: 'Nos vemos en Medellín.',
  reply_to_default: 'miguel.salazar@linku-ventures.co'
};

/** Límites de largo por campo (caracteres). */
export const EMAIL_TEMPLATE_MAX: Record<Exclude<keyof EmailTemplateSettings, 'contact_enabled'>, number> = {
  contact_lead: 120,
  contact_name: 80,
  contact_email: 254,
  contact_phone: 30,
  event_name: 80,
  event_date: 80,
  event_place: 120,
  map_place: 160,
  map_google_url: 500,
  map_waze_url: 500,
  legal_line: 300,
  closing_default: 150,
  reply_to_default: 254
};

const EMAIL_RE =
  /^[A-Za-z0-9.!#$%&*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;

/** Celular: opcional "+", dígitos, espacios, puntos, guiones y paréntesis. */
const PHONE_CHARS_RE = /^\+?[\d\s().-]+$/;

/** Solo dígitos (con "+" inicial si lo había): lo que va en el enlace tel:. */
export function phoneDigits(phone: string): string {
  const t = phone.trim();
  const digits = t.replace(/\D/g, '');
  return (t.startsWith('+') ? '+' : '') + digits;
}

export function isValidPhone(phone: string): boolean {
  const t = phone.trim();
  if (!PHONE_CHARS_RE.test(t)) return false;
  const n = t.replace(/\D/g, '').length;
  return n >= 7 && n <= 15;
}

function isHttpsUrl(u: string): boolean {
  try {
    return new URL(u).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Una sola línea, sin saltos, recortada. */
function line(v: unknown): string {
  return typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim() : '';
}

/**
 * Completa con los valores por defecto lo que falte o venga con tipo raro
 * (fila vieja de site_settings, JSON editado a mano, etc.). No valida.
 */
export function normalizeTemplateSettings(raw: unknown): EmailTemplateSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = { ...EMAIL_TEMPLATE_DEFAULTS };
  out.contact_enabled =
    typeof r.contact_enabled === 'boolean' ? r.contact_enabled : EMAIL_TEMPLATE_DEFAULTS.contact_enabled;
  (Object.keys(EMAIL_TEMPLATE_MAX) as Array<keyof typeof EMAIL_TEMPLATE_MAX>).forEach((k) => {
    if (typeof r[k] === 'string') out[k] = line(r[k]);
  });
  return out;
}

/**
 * Valida y limpia lo que llega del formulario. Los campos vacíos se aceptan
 * (la plantilla omite la línea); los que tienen valor deben ser válidos.
 */
export function validateTemplateSettings(
  input: unknown
): { ok: true; value: EmailTemplateSettings } | { ok: false; message: string } {
  const v = normalizeTemplateSettings(input);
  // normalize() rellena con defaults lo que no es string; aquí el formulario
  // siempre manda strings, así que un vacío se respeta como vacío.
  const r = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  (Object.keys(EMAIL_TEMPLATE_MAX) as Array<keyof typeof EMAIL_TEMPLATE_MAX>).forEach((k) => {
    if (typeof r[k] === 'string') v[k] = line(r[k]);
  });

  for (const k of Object.keys(EMAIL_TEMPLATE_MAX) as Array<keyof typeof EMAIL_TEMPLATE_MAX>) {
    if (v[k].length > EMAIL_TEMPLATE_MAX[k]) {
      return { ok: false, message: `${FIELD_LABEL[k]}: máximo ${EMAIL_TEMPLATE_MAX[k]} caracteres.` };
    }
  }
  if (v.contact_email && !EMAIL_RE.test(v.contact_email.toLowerCase())) {
    return { ok: false, message: 'El correo de contacto no es válido.' };
  }
  if (v.reply_to_default && !EMAIL_RE.test(v.reply_to_default.toLowerCase())) {
    return { ok: false, message: 'El correo "Responder a" por defecto no es válido.' };
  }
  if (v.contact_phone && !isValidPhone(v.contact_phone)) {
    return {
      ok: false,
      message: 'El celular de contacto no es válido: usa solo dígitos, espacios, guiones o paréntesis (7 a 15 dígitos), por ejemplo +57 300 000 0000.'
    };
  }
  if (v.map_google_url && !isHttpsUrl(v.map_google_url)) {
    return { ok: false, message: 'El enlace de Google Maps debe empezar por https://' };
  }
  if (v.map_waze_url && !isHttpsUrl(v.map_waze_url)) {
    return { ok: false, message: 'El enlace de Waze debe empezar por https://' };
  }
  v.contact_email = v.contact_email.toLowerCase();
  v.reply_to_default = v.reply_to_default.toLowerCase();
  return { ok: true, value: v };
}

const FIELD_LABEL: Record<keyof typeof EMAIL_TEMPLATE_MAX, string> = {
  contact_lead: 'La frase del contacto',
  contact_name: 'El nombre del contacto',
  contact_email: 'El correo de contacto',
  contact_phone: 'El celular de contacto',
  event_name: 'El nombre del evento',
  event_date: 'La fecha del evento',
  event_place: 'La sede del evento',
  map_place: 'El lugar del mapa',
  map_google_url: 'El enlace de Google Maps',
  map_waze_url: 'El enlace de Waze',
  legal_line: 'La nota legal',
  closing_default: 'El cierre por defecto',
  reply_to_default: 'El correo "Responder a" por defecto'
};
