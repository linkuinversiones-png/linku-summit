'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Send, FlaskConical, AlertTriangle, CheckCircle2, X, Users, Save, UserMinus, Ban } from 'lucide-react';
import { campaignEmail } from '@/lib/email/templates';
import {
  EMAIL_RE,
  MAX_EXCLUDE_ONCE,
  applyExclusions,
  filterAudience,
  validateCampaignInput,
  type AudienceEntry,
  type Exclusion
} from '@/lib/email/campaigns';
import { EMAIL_TEMPLATE_MAX, type EmailTemplateSettings } from '@/lib/email/template-settings';
import {
  addEmailExclusion,
  createCampaign,
  removeEmailExclusion,
  saveEmailTemplateDefaults,
  sendTestEmail,
  sendTestToRecipients,
  type Progress
} from './actions';
import { runCampaign } from './runner';

export type TierOption = { slug: string; name: string; internal: boolean };

const INPUT =
  'w-full rounded-xl border border-linku-border-2 bg-linku-bg-3 px-3.5 py-2.5 text-sm text-linku-text placeholder:text-linku-text-dim focus:border-linku-coral/50 focus:outline-none focus:ring-2 focus:ring-linku-coral/30';
const LABEL = 'text-xs font-semibold uppercase tracking-[0.15em] text-linku-text-muted';
const LIST_CAP = 300;
const MAX_TEST_PEOPLE = 5;

export default function EmailsClient({
  audience,
  tiers,
  templateDefaults,
  templateSaved,
  exclusions,
  exclusionsAvailable
}: {
  audience: AudienceEntry[];
  tiers: TierOption[];
  /** Textos de la plantilla guardados como valores por defecto (o los fijos de antes). */
  templateDefaults: EmailTemplateSettings;
  /** false = todavía no hay nada guardado en la base de datos. */
  templateSaved: boolean;
  /** Lista permanente "no enviar" (migración 0030). */
  exclusions: Exclusion[];
  /** false = la tabla aún no existe: solo se puede quitar gente de un envío puntual. */
  exclusionsAvailable: boolean;
}) {
  const router = useRouter();
  const [subject, setSubject] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [ctaLabel, setCtaLabel] = useState('');
  const [ctaUrl, setCtaUrl] = useState('');
  const [includeMap, setIncludeMap] = useState(false);
  const [boxTitle, setBoxTitle] = useState('');
  const [boxIntro, setBoxIntro] = useState('');
  const [boxLines, setBoxLines] = useState('');
  const [closing, setClosing] = useState(templateDefaults.closing_default);
  const [customDesign, setCustomDesign] = useState(false);
  const [replyTo, setReplyTo] = useState(templateDefaults.reply_to_default);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(tiers.map((t) => t.slug)));
  // Textos editables de la plantilla (contacto, fecha/sede, mapa, nota legal, evento).
  const [tpl, setTpl] = useState<EmailTemplateSettings>(templateDefaults);
  const [tplSaved, setTplSaved] = useState(templateSaved);
  const setTplField = <K extends keyof EmailTemplateSettings>(k: K, v: EmailTemplateSettings[K]) =>
    setTpl((prev) => ({ ...prev, [k]: v }));

  const [busy, setBusy] = useState<'test' | 'send' | 'tpl' | 'excl' | null>(null);
  // Prueba a personas específicas (selección sobre TODA la audiencia).
  const [query, setQuery] = useState('');
  const [testPeople, setTestPeople] = useState<AudienceEntry[]>([]);
  // Exclusiones: (1) solo de este envío (no se guarda) y (2) lista permanente "no enviar".
  const [excludedOnce, setExcludedOnce] = useState<AudienceEntry[]>([]);
  const [permanent, setPermanent] = useState<Exclusion[]>(exclusions);
  const [confirmingTest, setConfirmingTest] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const stopRef = useRef(false);

  const tierName = useMemo(() => new Map(tiers.map((t) => [t.slug, t.name])), [tiers]);
  // Destinatarios = categorías elegidas − lista permanente − quitados de este envío.
  const byTier = useMemo(() => filterAudience(audience, Array.from(selected)), [audience, selected]);
  const permanentEmails = useMemo(() => new Set(permanent.map((p) => p.email)), [permanent]);
  const afterPermanent = useMemo(() => applyExclusions(byTier, permanentEmails), [byTier, permanentEmails]);
  const recipients = useMemo(
    () => applyExclusions(afterPermanent, excludedOnce.map((p) => p.email)),
    [afterPermanent, excludedOnce]
  );
  const excludedPermanentCount = byTier.length - afterPermanent.length;
  const excludedOnceCount = afterPermanent.length - recipients.length;
  const input = {
    excludeEmails: excludedOnce.map((p) => p.email),
    subject,
    title,
    body,
    ctaLabel,
    ctaUrl,
    replyTo,
    tiers: Array.from(selected),
    includeMap,
    boxTitle,
    boxIntro,
    boxLines,
    closing,
    customDesign,
    template: tpl
  };

  // Vista previa con un nombre de ejemplo (se renderiza en iframe aislado).
  // Usa los mismos textos de plantilla (tpl) que luego viajan en `input`.
  const preview = useMemo(
    () =>
      campaignEmail({
        subject: subject || '(Asunto del correo)',
        title,
        imageBase: '/email',
        body: body || '(Escribe el mensaje…)',
        ctaLabel,
        ctaUrl,
        firstName: 'Carolina',
        email: 'carolina@ejemplo.com',
        includeMap,
        boxTitle,
        boxIntro,
        boxLines,
        closing,
        customDesign,
        template: tpl
      }),
    [subject, title, body, ctaLabel, ctaUrl, includeMap, boxTitle, boxIntro, boxLines, closing, customDesign, tpl]
  );

  function addExcludedOnce(a: AudienceEntry) {
    setExcludedOnce((prev) =>
      prev.length >= MAX_EXCLUDE_ONCE || prev.some((p) => p.email === a.email) ? prev : [...prev, a]
    );
    setConfirming(false);
  }

  async function onAddPermanent(email: string, name: string) {
    setFeedback(null);
    setBusy('excl');
    try {
      const r = await addEmailExclusion(email, name);
      if (r.ok) {
        const e = email.trim().toLowerCase();
        setPermanent((prev) =>
          prev.some((p) => p.email === e)
            ? prev
            : [{ email: e, name, created_at: new Date().toISOString() }, ...prev]
        );
        // Si ya estaba quitado solo de este envío, deja de hacer falta ahí.
        setExcludedOnce((prev) => prev.filter((p) => p.email !== e));
        setConfirming(false);
      }
      setFeedback({ ok: r.ok, text: r.message });
    } catch {
      setFeedback({ ok: false, text: 'No se pudo guardar la exclusión. Inténtalo de nuevo.' });
    } finally {
      setBusy(null);
    }
  }

  async function onRemovePermanent(email: string) {
    setFeedback(null);
    setBusy('excl');
    try {
      const r = await removeEmailExclusion(email);
      if (r.ok) {
        setPermanent((prev) => prev.filter((p) => p.email !== email));
        setConfirming(false);
      }
      setFeedback({ ok: r.ok, text: r.message });
    } catch {
      setFeedback({ ok: false, text: 'No se pudo quitar la exclusión. Inténtalo de nuevo.' });
    } finally {
      setBusy(null);
    }
  }

  async function onSaveTemplateDefaults() {
    setFeedback(null);
    setBusy('tpl');
    try {
      // El cierre y el "Responder a" actuales se guardan como valores por defecto.
      const r = await saveEmailTemplateDefaults({
        ...tpl,
        closing_default: closing,
        reply_to_default: replyTo
      });
      if (r.ok) {
        setTpl((prev) => ({ ...prev, closing_default: closing, reply_to_default: replyTo.trim().toLowerCase() }));
        setTplSaved(true);
      }
      setFeedback({ ok: r.ok, text: r.message });
    } catch {
      setFeedback({ ok: false, text: 'No se pudieron guardar los textos. Inténtalo de nuevo.' });
    } finally {
      setBusy(null);
    }
  }

  function toggleTier(slug: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
    setConfirming(false);
  }

  async function onTest() {
    setFeedback(null);
    const v = validateCampaignInput(input);
    if (!v.ok) return setFeedback({ ok: false, text: v.message });
    setBusy('test');
    try {
      const r = await sendTestEmail(input);
      setFeedback({ ok: r.ok, text: r.message });
    } catch {
      setFeedback({ ok: false, text: 'No se pudo enviar la prueba. Inténtalo de nuevo.' });
    } finally {
      setBusy(null);
    }
  }

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    return audience
      .filter(
        (a) =>
          !testPeople.some((p) => p.email === a.email) &&
          (a.email.includes(q) || a.name.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [audience, query, testPeople]);

  function addTestPerson(a: AudienceEntry) {
    setTestPeople((prev) => (prev.length >= MAX_TEST_PEOPLE ? prev : [...prev, a]));
    setQuery('');
    setConfirmingTest(false);
  }

  function onAskConfirmTest() {
    setFeedback(null);
    const v = validateCampaignInput(input);
    if (!v.ok) return setFeedback({ ok: false, text: v.message });
    setConfirmingTest(true);
  }

  async function onConfirmTest() {
    setConfirmingTest(false);
    setBusy('test');
    try {
      const r = await sendTestToRecipients(testPeople.map((p) => p.email), input);
      if (!r.ok) return setFeedback({ ok: false, text: r.message });
      const bad = r.results.filter((x) => !x.ok).length;
      setFeedback({
        ok: bad === 0,
        text: r.results
          .map((x) => `${x.ok ? 'Enviada' : 'FALLÓ'} a ${x.email}: ${x.detail}`)
          .join(' · ')
      });
    } catch {
      setFeedback({ ok: false, text: 'No se pudo enviar la prueba. Inténtalo de nuevo.' });
    } finally {
      setBusy(null);
    }
  }

  function onAskConfirm() {
    setFeedback(null);
    const v = validateCampaignInput(input);
    if (!v.ok) return setFeedback({ ok: false, text: v.message });
    if (recipients.length === 0) {
      return setFeedback({ ok: false, text: 'No hay destinatarios con esas categorías.' });
    }
    setConfirming(true);
  }

  async function onConfirmSend() {
    setConfirming(false);
    setBusy('send');
    stopRef.current = false;
    setProgress(null);
    try {
      const created = await createCampaign(input);
      if (!created.ok) {
        setFeedback({ ok: false, text: created.message });
        return;
      }
      setProgress({
        total: created.total,
        sent: 0,
        failed: 0,
        queued: created.total,
        sending: 0,
        status: 'sending'
      });
      const res = await runCampaign(created.campaignId, setProgress, () => stopRef.current);
      setFeedback({
        ok: res.ok,
        text: res.message ?? 'Envío terminado. Revisa el resultado en el historial.'
      });
    } catch {
      setFeedback({
        ok: false,
        text: 'Se interrumpió la conexión. Revisa el historial: si la campaña quedó en curso, puedes continuarla.'
      });
    } finally {
      setBusy(null);
      router.refresh();
    }
  }

  const sending = busy === 'send';

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="linku-card space-y-5 p-6">
        <h2 className="text-sm font-bold uppercase tracking-[0.18em] text-linku-coral">
          Nuevo correo
        </h2>

        <div className="space-y-1.5">
          <label className={LABEL} htmlFor="em-subject">Asunto</label>
          <input id="em-subject" className={INPUT} value={subject} maxLength={150}
            disabled={sending} onChange={(e) => setSubject(e.target.value)} />
        </div>

        <div className="space-y-1.5">
          <label className={LABEL} htmlFor="em-title">Título (opcional)</label>
          <input id="em-title" className={INPUT} value={title} maxLength={150}
            disabled={sending} onChange={(e) => setTitle(e.target.value)} />
          <p className="text-xs text-linku-text-dim">
            Es el titular grande del correo. Si lo dejas vacío se usa el asunto.
          </p>
        </div>

        <div className="space-y-1.5">
          <label className={LABEL} htmlFor="em-body">Mensaje</label>
          <textarea id="em-body" className={`${INPUT} min-h-[220px]`} value={body}
            disabled={sending} onChange={(e) => setBody(e.target.value)} />
          <div className="space-y-1 text-xs text-linku-text-dim">
            <p>
              Texto plano; no se interpreta HTML. Separa los bloques con una línea en blanco.
              Escribe <code>{'{{nombre}}'}</code> (primer nombre) o <code>{'{{correo}}'}</code>{' '}
              donde quieras. Formato opcional, al inicio de la línea:
            </p>
            <ul className="list-disc space-y-0.5 pl-5">
              <li><code># TÍTULO</code> encabezado de sección (coral, centrado, mayúsculas)</li>
              <li><code>## Subtítulo</code> subtítulo en negrita (seguido de su texto en la línea de abajo)</li>
              <li><code>&gt; Frase</code> frase destacada, centrada y en grande</li>
              <li><code>^ Texto</code> párrafo centrado (cada línea con ^)</li>
              <li><code>[Texto del botón](https://enlace)</code> botón, solo en su línea (puedes poner varios; solo https)</li>
              <li><code>---</code> línea separadora</li>
              <li><code>@redes</code> solo en su línea: íconos de Instagram y LinkedIn de LinkU, con enlace</li>
              <li><code>![texto alternativo](https://imagen)</code> imagen a todo el ancho, sola en su línea (solo https)</li>
              <li><code>[![texto alternativo](https://imagen)](https://enlace)</code> imagen que es un enlace, sola en su línea</li>
              <li><code>**negrita**</code> dentro de un párrafo</li>
            </ul>
          </div>
        </div>

        <div className="space-y-1">
          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-linku-border-2 bg-linku-bg-3 px-3.5 py-2.5 text-sm text-linku-text">
            <input type="checkbox" checked={customDesign} disabled={sending}
              onChange={(e) => setCustomDesign(e.target.checked)} />
            Usar solo mi diseño (sin la plantilla de LinkU)
          </label>
          <p className="text-xs text-linku-text-dim">
            Para correos diseñados como imágenes. Se omiten banners, frase, título, contacto y pie; se mantiene la nota legal.
          </p>
        </div>

        <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-linku-border-2 bg-linku-bg-3 px-3.5 py-2.5 text-sm text-linku-text">
          <input type="checkbox" checked={includeMap} disabled={sending}
            onChange={(e) => setIncludeMap(e.target.checked)} />
          Incluir <strong>Cómo llegar</strong> (mapa del Country Club)
        </label>

        <div className="space-y-4 rounded-xl border border-linku-border bg-linku-bg-3/50 p-4">
          <div>
            <p className={LABEL}>Contacto</p>
            <p className="mt-1 text-xs text-linku-text-dim">
              Bloque del pie &quot;¿Tienes alguna duda?&quot;. Un campo vacío se omite del correo. No se
              interpreta HTML.
            </p>
          </div>
          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-linku-border-2 bg-linku-bg-3 px-3.5 py-2.5 text-sm text-linku-text">
            <input type="checkbox" checked={tpl.contact_enabled} disabled={sending}
              onChange={(e) => setTplField('contact_enabled', e.target.checked)} />
            Mostrar bloque de contacto
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className={LABEL} htmlFor="em-contact-lead">Frase</label>
              <input id="em-contact-lead" className={INPUT} value={tpl.contact_lead}
                maxLength={EMAIL_TEMPLATE_MAX.contact_lead} disabled={sending || !tpl.contact_enabled}
                placeholder="¿Tienes alguna duda? Escríbele a"
                onChange={(e) => setTplField('contact_lead', e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className={LABEL} htmlFor="em-contact-name">Nombre del contacto</label>
              <input id="em-contact-name" className={INPUT} value={tpl.contact_name}
                maxLength={EMAIL_TEMPLATE_MAX.contact_name} disabled={sending || !tpl.contact_enabled}
                onChange={(e) => setTplField('contact_name', e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className={LABEL} htmlFor="em-contact-email">Correo de contacto</label>
              <input id="em-contact-email" type="email" className={INPUT} value={tpl.contact_email}
                maxLength={EMAIL_TEMPLATE_MAX.contact_email} disabled={sending || !tpl.contact_enabled}
                placeholder="nombre@dominio.com"
                onChange={(e) => setTplField('contact_email', e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className={LABEL} htmlFor="em-contact-phone">Celular / WhatsApp</label>
              <input id="em-contact-phone" type="tel" className={INPUT} value={tpl.contact_phone}
                maxLength={EMAIL_TEMPLATE_MAX.contact_phone} disabled={sending || !tpl.contact_enabled}
                placeholder="+57 300 000 0000"
                onChange={(e) => setTplField('contact_phone', e.target.value)} />
              <p className="text-xs text-linku-text-dim">Con indicativo del país; el enlace tel: usa solo los dígitos.</p>
            </div>
          </div>

          <details className="group">
            <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.15em] text-linku-text-muted">
              Textos fijos del correo (fecha, sede, mapa, nota legal)
            </summary>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className={LABEL} htmlFor="em-event-date">Fecha (pie)</label>
                <input id="em-event-date" className={INPUT} value={tpl.event_date}
                  maxLength={EMAIL_TEMPLATE_MAX.event_date} disabled={sending}
                  onChange={(e) => setTplField('event_date', e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <label className={LABEL} htmlFor="em-event-place">Sede (pie)</label>
                <input id="em-event-place" className={INPUT} value={tpl.event_place}
                  maxLength={EMAIL_TEMPLATE_MAX.event_place} disabled={sending}
                  onChange={(e) => setTplField('event_place', e.target.value)} />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <label className={LABEL} htmlFor="em-event-name">Nombre del evento</label>
                <input id="em-event-name" className={INPUT} value={tpl.event_name}
                  maxLength={EMAIL_TEMPLATE_MAX.event_name} disabled={sending}
                  onChange={(e) => setTplField('event_name', e.target.value)} />
                <p className="text-xs text-linku-text-dim">
                  Texto alternativo de los banners y encabezado de la versión en texto plano.
                </p>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <label className={LABEL} htmlFor="em-map-place">Cómo llegar: lugar</label>
                <input id="em-map-place" className={INPUT} value={tpl.map_place}
                  maxLength={EMAIL_TEMPLATE_MAX.map_place} disabled={sending}
                  onChange={(e) => setTplField('map_place', e.target.value)} />
                <p className="text-xs text-linku-text-dim">
                  La imagen del mapa es fija (Country Club). Si cambia la sede, hay que reemplazarla aparte.
                </p>
              </div>
              <div className="space-y-1.5">
                <label className={LABEL} htmlFor="em-map-google">Cómo llegar: Google Maps</label>
                <input id="em-map-google" className={INPUT} value={tpl.map_google_url} placeholder="https://"
                  maxLength={EMAIL_TEMPLATE_MAX.map_google_url} disabled={sending}
                  onChange={(e) => setTplField('map_google_url', e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <label className={LABEL} htmlFor="em-map-waze">Cómo llegar: Waze</label>
                <input id="em-map-waze" className={INPUT} value={tpl.map_waze_url} placeholder="https://"
                  maxLength={EMAIL_TEMPLATE_MAX.map_waze_url} disabled={sending}
                  onChange={(e) => setTplField('map_waze_url', e.target.value)} />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <label className={LABEL} htmlFor="em-legal">Nota legal (primera línea)</label>
                <input id="em-legal" className={INPUT} value={tpl.legal_line}
                  maxLength={EMAIL_TEMPLATE_MAX.legal_line} disabled={sending}
                  onChange={(e) => setTplField('legal_line', e.target.value)} />
                <p className="text-xs text-linku-text-dim">
                  La línea con la razón social y el NIT no se puede cambiar.
                </p>
              </div>
            </div>
          </details>

          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={onSaveTemplateDefaults} disabled={busy !== null}
              className="inline-flex items-center gap-2 rounded-xl border border-linku-border-2 px-4 py-2 text-sm font-semibold text-linku-text transition hover:bg-white/5 disabled:opacity-50">
              {busy === 'tpl' ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
              Guardar como valores por defecto
            </button>
            <p className="text-xs text-linku-text-dim">
              {tplSaved
                ? 'Guarda el contacto, los textos fijos, la frase de cierre y el "Responder a" actuales para los próximos correos.'
                : 'Todavía se usan los valores de fábrica. Guarda para que queden como valores por defecto.'}
            </p>
          </div>
        </div>

        <div className="space-y-4 rounded-xl border border-linku-border bg-linku-bg-3/50 p-4">
          <p className={LABEL}>Recuadro destacado (opcional)</p>
          <div className="space-y-1.5">
            <label className={LABEL} htmlFor="em-box-title">Título del recuadro</label>
            <input id="em-box-title" className={INPUT} value={boxTitle} maxLength={80}
              placeholder="Ej. Tus citas 1:1" disabled={sending}
              onChange={(e) => setBoxTitle(e.target.value)} />
            <p className="text-xs text-linku-text-dim">Se muestra en mayúsculas, en coral.</p>
          </div>
          <div className="space-y-1.5">
            <label className={LABEL} htmlFor="em-box-intro">Texto del recuadro</label>
            <textarea id="em-box-intro" className={`${INPUT} min-h-[90px]`} value={boxIntro}
              maxLength={1000} disabled={sending} onChange={(e) => setBoxIntro(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <label className={LABEL} htmlFor="em-box-lines">Líneas del recuadro</label>
            <textarea id="em-box-lines" className={`${INPUT} min-h-[90px]`} value={boxLines}
              maxLength={1500} disabled={sending} onChange={(e) => setBoxLines(e.target.value)} />
            <p className="text-xs text-linku-text-dim">
              Una por línea, con el formato <code>Etiqueta: valor</code> (la etiqueta sale en
              coral y negrita; ej. <code>Usuario: {'{{correo}}'}</code>). Una línea sin dos puntos
              se muestra tal cual. También sirven <code>{'{{nombre}}'}</code> y{' '}
              <code>{'{{correo}}'}</code>.
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className={LABEL} htmlFor="em-cta-label">Botón: texto (opcional)</label>
            <input id="em-cta-label" className={INPUT} value={ctaLabel} maxLength={60}
              disabled={sending} onChange={(e) => setCtaLabel(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <label className={LABEL} htmlFor="em-cta-url">Botón: enlace https</label>
            <input id="em-cta-url" className={INPUT} value={ctaUrl} placeholder="https://"
              disabled={sending} onChange={(e) => setCtaUrl(e.target.value)} />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className={LABEL} htmlFor="em-closing">Frase de cierre</label>
          <input id="em-closing" className={INPUT} value={closing} maxLength={150}
            disabled={sending} onChange={(e) => setClosing(e.target.value)} />
          <p className="text-xs text-linku-text-dim">
            Va al final, antes del contacto. Déjala vacía para no mostrar ninguna. &quot;Guardar como
            valores por defecto&quot; (sección Contacto) también guarda esta frase.
          </p>
        </div>

        <div className="space-y-1.5">
          <label className={LABEL} htmlFor="em-reply">Responder a</label>
          <input id="em-reply" type="email" className={INPUT} value={replyTo}
            placeholder="Vacío = responden al remitente"
            disabled={sending} onChange={(e) => setReplyTo(e.target.value)} />
          <p className="text-xs text-linku-text-dim">
            Adonde llegan las respuestas. Vacío = llegan al remitente (noreply@linkusummit.com,
            buzón que nadie lee). &quot;Guardar como valores por defecto&quot; también guarda este correo.
          </p>
        </div>

        <fieldset className="space-y-2" disabled={sending}>
          <legend className={LABEL}>Categorías de entrada</legend>
          <div className="flex flex-wrap gap-2">
            {tiers.map((t) => (
              <label key={t.slug}
                className="flex cursor-pointer items-center gap-2 rounded-lg border border-linku-border-2 bg-linku-bg-3 px-3 py-1.5 text-sm text-linku-text">
                <input type="checkbox" checked={selected.has(t.slug)}
                  onChange={() => toggleTier(t.slug)} />
                {t.name}
                {t.internal && <span className="text-[10px] text-linku-text-dim">(interna)</span>}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="rounded-xl border border-linku-border bg-linku-bg-3/50 p-4">
          <p className="text-sm font-semibold text-linku-text">
            {recipients.length} destinatario{recipients.length === 1 ? '' : 's'}
          </p>
          {(excludedPermanentCount > 0 || excludedOnceCount > 0) && (
            <p className="mt-1 text-xs text-linku-text-dim">
              De {byTier.length} en las categorías elegidas:{' '}
              {excludedPermanentCount > 0 && (
                <>{excludedPermanentCount} en la lista &quot;no enviar&quot;</>
              )}
              {excludedPermanentCount > 0 && excludedOnceCount > 0 && ' · '}
              {excludedOnceCount > 0 && <>{excludedOnceCount} quitad{excludedOnceCount === 1 ? 'o' : 'os'} solo de este envío</>}
              .
            </p>
          )}
          <details className="mt-2">
            <summary className="cursor-pointer text-xs text-linku-text-muted">
              Ver lista (nombre · correo · categorías)
            </summary>
            <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto text-xs text-linku-text-muted">
              {recipients.slice(0, LIST_CAP).map((r) => (
                <li key={r.email}>
                  <span className="text-linku-text">{r.name || '(sin nombre)'}</span> · {r.email} ·{' '}
                  {r.tiers.map((s) => tierName.get(s) ?? s).join(', ')}
                </li>
              ))}
              {recipients.length > LIST_CAP && (
                <li>… y {recipients.length - LIST_CAP} más.</li>
              )}
            </ul>
          </details>
        </div>

        {feedback && (
          <p className={`flex items-start gap-2 rounded-lg border px-4 py-3 text-sm ${
            feedback.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
              : 'border-red-500/30 bg-red-500/10 text-red-200'
          }`}>
            {feedback.ok ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
              : <AlertTriangle size={16} className="mt-0.5 shrink-0" />}
            <span>{feedback.text}</span>
          </p>
        )}

        {progress && (
          <div className="rounded-xl border border-linku-border bg-linku-bg-3/50 p-4 text-sm text-linku-text">
            <div className="h-2 overflow-hidden rounded-full bg-linku-bg">
              <div className="h-full bg-linku-coral transition-all"
                style={{ width: `${progress.total ? ((progress.sent + progress.failed) / progress.total) * 100 : 0}%` }} />
            </div>
            <p className="mt-2">
              Enviados {progress.sent} · Fallidos {progress.failed} · Total {progress.total}
            </p>
            {sending && (
              <>
                <p className="mt-1 text-xs text-linku-text-dim">
                  No cierres esta pestaña. Si la cierras, continúa desde el historial.
                </p>
                <button type="button" onClick={() => { stopRef.current = true; }}
                  className="mt-2 text-xs underline text-linku-text-muted">
                  Pausar
                </button>
              </>
            )}
          </div>
        )}

        <div className="space-y-3 rounded-xl border border-linku-border bg-linku-bg-3/50 p-4">
          <p className={LABEL}>Enviar prueba a personas específicas (máx. {MAX_TEST_PEOPLE})</p>
          <input className={INPUT} value={query} placeholder="Buscar por nombre o correo…"
            disabled={sending || testPeople.length >= MAX_TEST_PEOPLE}
            onChange={(e) => setQuery(e.target.value)} />
          {matches.length > 0 && (
            <ul className="max-h-48 overflow-y-auto rounded-lg border border-linku-border-2 text-xs">
              {matches.map((a) => (
                <li key={a.email}>
                  <button type="button" onClick={() => addTestPerson(a)}
                    className="w-full px-3 py-2 text-left text-linku-text-muted hover:bg-white/5">
                    <span className="text-linku-text">{a.name || '(sin nombre)'}</span> · {a.email} ·{' '}
                    {a.tiers.map((s) => tierName.get(s) ?? s).join(', ')}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {testPeople.length > 0 && (
            <ul className="space-y-1">
              {testPeople.map((p) => (
                <li key={p.email}
                  className="flex items-center justify-between gap-2 rounded-lg bg-linku-bg px-3 py-1.5 text-xs text-linku-text-muted">
                  <span><span className="text-linku-text">{p.name || '(sin nombre)'}</span> · {p.email}</span>
                  <button type="button" aria-label={`Quitar ${p.email}`} disabled={busy !== null}
                    onClick={() => { setTestPeople((prev) => prev.filter((x) => x.email !== p.email)); setConfirmingTest(false); }}>
                    <X size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {confirmingTest ? (
            <div className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
              <p className="text-sm font-semibold text-amber-100">
                Se enviará [PRUEBA] &quot;{subject}&quot; a:{' '}
                {testPeople.map((p) => `${p.name || '(sin nombre)'} <${p.email}>`).join(', ')}.
                ¿Confirmas?
              </p>
              <div className="flex gap-2">
                <button type="button" onClick={onConfirmTest}
                  className="inline-flex items-center gap-2 rounded-xl bg-linku-coral px-4 py-2 text-sm font-semibold text-white">
                  <Send size={16} /> Sí, enviar prueba
                </button>
                <button type="button" onClick={() => setConfirmingTest(false)}
                  className="rounded-xl border border-linku-border-2 px-4 py-2 text-sm text-linku-text-muted">
                  Cancelar
                </button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={onAskConfirmTest}
              disabled={busy !== null || testPeople.length === 0}
              className="inline-flex items-center gap-2 rounded-xl border border-linku-border-2 px-5 py-2.5 text-sm font-semibold text-linku-text transition hover:bg-white/5 disabled:opacity-50">
              <Users size={16} />
              Enviar prueba a {testPeople.length} persona{testPeople.length === 1 ? '' : 's'}
            </button>
          )}
        </div>

        <div className="space-y-3 rounded-xl border border-linku-border bg-linku-bg-3/50 p-4">
          <div>
            <p className={LABEL}>Quitar personas solo de este correo</p>
            <p className="mt-1 text-xs text-linku-text-dim">
              No reciben este envío, pero sí los siguientes. No se guarda. El contador de
              destinatarios se actualiza al instante.
            </p>
          </div>
          <PersonSearch
            pool={afterPermanent}
            exclude={new Set(excludedOnce.map((p) => p.email))}
            placeholder="Buscar por nombre o correo entre los destinatarios…"
            disabled={sending || excludedOnce.length >= MAX_EXCLUDE_ONCE}
            tierName={tierName}
            onPick={(a) => addExcludedOnce(a)}
            pickLabel="Quitar de este envío"
          />
          {excludedOnce.length > 0 && (
            <ul className="space-y-1">
              {excludedOnce.map((p) => (
                <li key={p.email}
                  className="flex items-center justify-between gap-2 rounded-lg bg-linku-bg px-3 py-1.5 text-xs text-linku-text-muted">
                  <span><UserMinus size={12} className="mr-1 inline" /><span className="text-linku-text">{p.name || '(sin nombre)'}</span> · {p.email}</span>
                  <button type="button" aria-label={`Volver a incluir a ${p.email}`} disabled={busy !== null}
                    onClick={() => { setExcludedOnce((prev) => prev.filter((x) => x.email !== p.email)); setConfirming(false); }}>
                    <X size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-3 rounded-xl border border-linku-border bg-linku-bg-3/50 p-4">
          <div>
            <p className={LABEL}>Lista permanente: no enviar nunca</p>
            <p className="mt-1 text-xs text-linku-text-dim">
              Quien esté aquí no recibe ningún envío masivo, hoy ni después, aunque tenga entrada
              pagada. Se guarda en la base de datos y aplica a todas las campañas. Las pruebas a
              personas específicas sí se les pueden enviar (es una elección explícita tuya).
            </p>
          </div>
          {!exclusionsAvailable ? (
            <p className="text-xs text-amber-200">
              Disponible cuando se aplique la migración 0030 (se aplica sola al publicar).
            </p>
          ) : (
            <>
              <PersonSearch
                pool={audience}
                exclude={permanentEmails}
                placeholder="Buscar por nombre o correo, o escribir un correo completo…"
                disabled={busy !== null}
                tierName={tierName}
                onPick={(a) => onAddPermanent(a.email, a.name)}
                pickLabel="No enviar nunca"
                allowFreeEmail
              />
              {permanent.length > 0 ? (
                <details open={permanent.length <= 8}>
                  <summary className="cursor-pointer text-xs text-linku-text-muted">
                    {permanent.length} correo{permanent.length === 1 ? '' : 's'} en la lista
                  </summary>
                  <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
                    {permanent.map((p) => (
                      <li key={p.email}
                        className="flex items-center justify-between gap-2 rounded-lg bg-linku-bg px-3 py-1.5 text-xs text-linku-text-muted">
                        <span><Ban size={12} className="mr-1 inline text-linku-coral" /><span className="text-linku-text">{p.name || '(sin nombre)'}</span> · {p.email}</span>
                        <button type="button" aria-label={`Quitar a ${p.email} de la lista no enviar`}
                          disabled={busy !== null} onClick={() => onRemovePermanent(p.email)}
                          className="text-[11px] underline">
                          Volver a permitir
                        </button>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : (
                <p className="text-xs text-linku-text-dim">La lista está vacía.</p>
              )}
            </>
          )}
        </div>

        {confirming ? (
          <div className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
            <p className="text-sm font-semibold text-amber-100">
              Vas a enviar a {recipients.length} persona{recipients.length === 1 ? '' : 's'}.
              ¿Confirmas?
            </p>
            <p className="text-xs text-amber-200/80">
              Asunto: {subject}. El envío no se puede deshacer.
              {(excludedPermanentCount > 0 || excludedOnceCount > 0) && (
                <> Quedan fuera {excludedPermanentCount + excludedOnceCount} persona{excludedPermanentCount + excludedOnceCount === 1 ? '' : 's'} (lista &quot;no enviar&quot; y quitadas de este envío).</>
              )}
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={onConfirmSend}
                className="inline-flex items-center gap-2 rounded-xl bg-linku-coral px-5 py-2.5 text-sm font-semibold text-white shadow-coral-glow transition hover:bg-linku-coral-soft">
                <Send size={16} /> Sí, enviar
              </button>
              <button type="button" onClick={() => setConfirming(false)}
                className="rounded-xl border border-linku-border-2 px-5 py-2.5 text-sm text-linku-text-muted">
                Cancelar
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={onTest} disabled={busy !== null}
              className="inline-flex items-center gap-2 rounded-xl border border-linku-border-2 px-5 py-2.5 text-sm font-semibold text-linku-text transition hover:bg-white/5 disabled:opacity-50">
              {busy === 'test' ? <Loader2 size={16} className="animate-spin" /> : <FlaskConical size={16} />}
              Enviarme una prueba
            </button>
            <button type="button" onClick={onAskConfirm} disabled={busy !== null}
              className="inline-flex items-center gap-2 rounded-xl bg-linku-coral px-5 py-2.5 text-sm font-semibold text-white shadow-coral-glow transition hover:bg-linku-coral-soft disabled:opacity-50">
              {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
              {sending ? 'Enviando…' : 'Crear y enviar'}
            </button>
          </div>
        )}
      </div>

      <div className="linku-card p-6">
        <h2 className="text-sm font-bold uppercase tracking-[0.18em] text-linku-coral">
          Vista previa
        </h2>
        <p className="mt-1 text-xs text-linku-text-dim">Con el nombre de ejemplo &quot;Carolina&quot;.
          {customDesign && <strong className="text-linku-coral"> Modo: diseño propio (sin plantilla de LinkU).</strong>}
        </p>
        <iframe title="Vista previa del correo" srcDoc={preview.html} sandbox=""
          className="mt-4 h-[640px] w-full rounded-xl border border-linku-border bg-[#050814]" />
      </div>
    </div>
  );
}

/**
 * Buscador de personas (nombre o correo) sobre una lista dada. Con
 * `allowFreeEmail`, un correo completo que no esté en la lista también se
 * puede elegir (para excluir a alguien que aún no ha comprado).
 */
function PersonSearch({
  pool,
  exclude,
  placeholder,
  disabled,
  tierName,
  onPick,
  pickLabel,
  allowFreeEmail = false
}: {
  pool: AudienceEntry[];
  /** Correos que ya están elegidos (no se vuelven a ofrecer). */
  exclude: Set<string>;
  placeholder: string;
  disabled: boolean;
  tierName: Map<string, string>;
  onPick: (a: AudienceEntry) => void;
  pickLabel: string;
  allowFreeEmail?: boolean;
}) {
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();
  const matches = useMemo(() => {
    if (query.length < 2) return [];
    return pool
      .filter(
        (a) =>
          !exclude.has(a.email) &&
          (a.email.includes(query) || a.name.toLowerCase().includes(query))
      )
      .slice(0, 8);
  }, [pool, exclude, query]);
  const freeEmail =
    allowFreeEmail &&
    EMAIL_RE.test(query) &&
    !exclude.has(query) &&
    !matches.some((m) => m.email === query);

  function pick(a: AudienceEntry) {
    onPick(a);
    setQ('');
  }

  return (
    <div className="space-y-2">
      <input className={INPUT} value={q} placeholder={placeholder} disabled={disabled}
        onChange={(e) => setQ(e.target.value)} />
      {(matches.length > 0 || freeEmail) && (
        <ul className="max-h-48 overflow-y-auto rounded-lg border border-linku-border-2 text-xs">
          {matches.map((a) => (
            <li key={a.email}>
              <button type="button" disabled={disabled} onClick={() => pick(a)}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-linku-text-muted hover:bg-white/5 disabled:opacity-50">
                <span>
                  <span className="text-linku-text">{a.name || '(sin nombre)'}</span> · {a.email}
                  {a.tiers.length > 0 && <> · {a.tiers.map((s) => tierName.get(s) ?? s).join(', ')}</>}
                </span>
                <span className="shrink-0 text-[11px] text-linku-coral">{pickLabel}</span>
              </button>
            </li>
          ))}
          {freeEmail && (
            <li>
              <button type="button" disabled={disabled}
                onClick={() => pick({ email: query, name: '', tiers: [] })}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-linku-text-muted hover:bg-white/5 disabled:opacity-50">
                <span>{query} <span className="text-linku-text-dim">(no está entre los asistentes)</span></span>
                <span className="shrink-0 text-[11px] text-linku-coral">{pickLabel}</span>
              </button>
            </li>
          )}
        </ul>
      )}
      {query.length >= 2 && matches.length === 0 && !freeEmail && (
        <p className="text-xs text-linku-text-dim">
          Sin coincidencias{allowFreeEmail ? '. Escribe el correo completo para agregarlo igual.' : '.'}
        </p>
      )}
    </div>
  );
}
