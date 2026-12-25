/**
 * L'AVIS DE CAPTURE — « Alice a capturé l'éphémère du 07/10/2026 à 14:05 »,
 * « Alice a tenté de capturer un message à vue unique — impossible » (#9617).
 *
 * Même contrat que les autres avis du fil (`join-notice.ts`,
 * `conversation-notice.ts`) : le sens voyage dans `Message.metadata`, jamais
 * dans le texte. La phrase se compose CHEZ LE LECTEUR, dans sa langue et son
 * fuseau ({@link captureNoticeText}) : l'heure dite est l'heure d'ENVOI de
 * l'éphémère capturé, et deux lecteurs de fuseaux différents ne lisent pas le
 * même jour. Le `content` stocké n'est qu'un repli
 * ({@link captureNoticeFallbackText}) pour les clients antérieurs à ce `kind`,
 * qui affichent le texte d'un message système qu'ils ne reconnaissent pas.
 *
 * L'avis ne porte AUCUN contenu du message capturé — ni texte, ni pièce, ni
 * aperçu : son identifiant, sa nature, son heure d'envoi. Il est donc admis
 * tel quel dans une conversation chiffrée de bout en bout.
 */

import { CONTENT_CAPTURE_KINDS, type ContentCaptureKind } from '../types/content-capture-kinds.js';
import type { ContentCaptureVerdict, ContentExitNature } from './content-exit-law.js';
import { parseNoticeActor, type NoticeActor } from './conversation-notice.js';
import {
  CONVERSATION_PREVIEW_LANGUAGES,
  normalizeConversationPreviewLanguage,
  type ConversationPreviewLanguage,
} from './conversation-preview-strings.js';

export const CAPTURE_NOTICE_KIND = 'content-capture' as const;

/** Les sept langues du produit — celles du catalogue de l'aperçu de liste. */
export const CAPTURE_NOTICE_LANGUAGES = CONVERSATION_PREVIEW_LANGUAGES;

/** Les natures qu'un avis peut nommer : tout sauf l'ordinaire, dont la capture est libre. */
export type CapturedNature = Exclude<ContentExitNature, 'ordinary'>;
export type CaptureNoticeOutcome = Exclude<ContentCaptureVerdict, 'free'>;

/**
 * Celui qui a capturé. Un nom affiché n'est pas une identité : un invité peut
 * s'appeler « Bob ». L'avis dit donc si l'acteur a un compte, et son pseudo
 * quand il en a un (audit #9617, A8) — comme l'avis d'arrivée.
 */
export type CaptureNoticeActor = NoticeActor & {
  readonly isAnonymous: boolean;
  /** Pseudo d'un inscrit ; jamais posé pour un invité. */
  readonly username?: string;
};

export type CaptureNoticeMetadata = {
  readonly kind: typeof CAPTURE_NOTICE_KIND;
  /** Celui qui a capturé — l'auteur de l'avis. */
  readonly actor: CaptureNoticeActor;
  readonly capturedMessageId: string;
  readonly nature: CapturedNature;
  /** `blocked` : vue unique, l'image était noire — une TENTATIVE. `announced` : la capture a eu lieu. */
  readonly outcome: CaptureNoticeOutcome;
  readonly captureKind: ContentCaptureKind;
  /** Heure d'ENVOI du message capturé, ISO 8601. */
  readonly sentAt: string;
  /** #18830 — captures DISTINCTES de cette sorte sur ce message ; absent = une. */
  readonly count?: number;
  /** #18830 — durée cumulée des enregistrements, en secondes ; absent = inconnue. */
  readonly recordedSeconds?: number;
};

const isPositiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0;

/** Le nombre et la durée ne s'écrivent que s'ils DISENT quelque chose : un avis d'une seule capture garde la forme d'avant. */
function tally(count: unknown, recordedSeconds: unknown): Pick<CaptureNoticeMetadata, 'count' | 'recordedSeconds'> {
  return {
    ...(isPositiveInteger(count) && count > 1 ? { count } : {}),
    ...(isPositiveInteger(recordedSeconds) ? { recordedSeconds } : {}),
  };
}

const CAPTURED_NATURES: ReadonlySet<string> = new Set<CapturedNature>(['timed-flame', 'after-read-flame', 'view-once']);

/** L'issue que la loi de sortie DOIT rendre pour cette nature — vue unique noire, flammes annoncées. */
export const captureNoticeOutcomeOf = (nature: CapturedNature): CaptureNoticeOutcome =>
  nature === 'view-once' ? 'blocked' : 'announced';
const outcomeOf = captureNoticeOutcomeOf;

const NAME_MAX_LENGTH = 64;
// Contrôles C0/C1, marques et isolats de direction, séparateurs de ligne.
const UNSAFE_NAME_CHARACTERS = /[\u0000-\u001F\u007F-\u009F\u061C\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/g;

/**
 * Un nom tel qu'il peut s'écrire dans un avis : sans contrôle de direction ni
 * caractère de contrôle (un `U+202E` retournerait la phrase), espaces resserrés,
 * borné. Vide ⇒ « ? ».
 */
export function sanitizeNoticeName(raw: string): string {
  const cleaned = raw.replace(UNSAFE_NAME_CHARACTERS, '').replace(/\s+/g, ' ').trim();
  const bounded = Array.from(cleaned).slice(0, NAME_MAX_LENGTH).join('').trim();
  return bounded === '' ? '?' : bounded;
}

/** L'acteur tel qu'un avis l'écrit : nom et pseudo nettoyés, le pseudo pour un inscrit seulement. */
export function sanitizedNoticeActor(actor: CaptureNoticeActor): CaptureNoticeActor {
  const username = !actor.isAnonymous && actor.username ? sanitizeNoticeName(actor.username) : undefined;
  return {
    participantId: actor.participantId,
    displayName: sanitizeNoticeName(actor.displayName),
    isAnonymous: actor.isAnonymous,
    ...(username && username !== '?' ? { username } : {}),
  };
}

/** La SEULE fabrique de la métadonnée : l'issue se dérive de la nature, jamais de l'appelant. */
export function captureNoticeMetadata(input: {
  readonly actor: CaptureNoticeActor;
  readonly capturedMessageId: string;
  readonly nature: CapturedNature;
  readonly captureKind: ContentCaptureKind;
  readonly sentAt: Date;
  readonly count?: number;
  readonly recordedSeconds?: number;
}): CaptureNoticeMetadata {
  return {
    kind: CAPTURE_NOTICE_KIND,
    actor: sanitizedNoticeActor(input.actor),
    capturedMessageId: input.capturedMessageId,
    nature: input.nature,
    outcome: outcomeOf(input.nature),
    captureKind: input.captureKind,
    sentAt: input.sentAt.toISOString(),
    ...tally(input.count, input.recordedSeconds),
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

const isCaptureKind = (value: unknown): value is ContentCaptureKind =>
  typeof value === 'string' && (CONTENT_CAPTURE_KINDS as readonly string[]).includes(value);

const isCapturedNature = (value: unknown): value is CapturedNature =>
  typeof value === 'string' && CAPTURED_NATURES.has(value);

const isInstant = (value: unknown): value is string =>
  typeof value === 'string' && !Number.isNaN(new Date(value).getTime());

/** Lit l'acteur d'un avis, ou rend `null` : sans `isAnonymous` il ne se lit pas, et un pseudo trouvé chez un invité s'ignore. */
export function parseCaptureNoticeActor(value: unknown): CaptureNoticeActor | null {
  const base = parseNoticeActor(value);
  const raw = asRecord(value);
  if (!base || !raw || typeof raw.isAnonymous !== 'boolean') return null;
  if (raw.username !== undefined && typeof raw.username !== 'string') return null;
  return { ...base, isAnonymous: raw.isAnonymous, ...(raw.username && !raw.isAnonymous ? { username: raw.username } : {}) };
}

/**
 * Lit `Message.metadata` comme un avis de capture, ou rend `null`. VALIDE
 * plutôt que caste : une issue qui contredit la nature (vue unique « annoncée »,
 * flamme « bloquée ») est une forme fausse, pas un avis.
 */
export function parseCaptureNotice(metadata: unknown): CaptureNoticeMetadata | null {
  const raw = asRecord(metadata);
  if (!raw || raw.kind !== CAPTURE_NOTICE_KIND) return null;
  const actor = parseCaptureNoticeActor(raw.actor);
  if (!actor) return null;
  if (typeof raw.capturedMessageId !== 'string' || !raw.capturedMessageId) return null;
  if (!isCapturedNature(raw.nature)) return null;
  const outcome = outcomeOf(raw.nature);
  if (raw.outcome !== outcome) return null;
  if (!isCaptureKind(raw.captureKind) || !isInstant(raw.sentAt)) return null;
  return {
    kind: CAPTURE_NOTICE_KIND,
    actor,
    capturedMessageId: raw.capturedMessageId,
    nature: raw.nature,
    outcome,
    captureKind: raw.captureKind,
    sentAt: raw.sentAt,
    ...tally(raw.count, raw.recordedSeconds),
  };
}

const GUEST: Readonly<Record<ConversationPreviewLanguage, string>> = {
  fr: 'invité',
  en: 'guest',
  es: 'invitado',
  pt: 'convidado',
  de: 'Gast',
  it: 'ospite',
  ar: 'ضيف',
};

/** « Bob (@bob) » pour un inscrit, « Bob (invité) » pour un invité. */
export function captureNoticeActorLabel(actor: CaptureNoticeActor, language: ConversationPreviewLanguage): string {
  const name = sanitizeNoticeName(actor.displayName);
  if (actor.isAnonymous) return `${name} (${GUEST[language]})`;
  return actor.username ? `${name} (@${sanitizeNoticeName(actor.username)})` : name;
}

type Templates = {
  readonly screenshot: string;
  readonly recording: string;
  readonly blockedScreenshot: string;
  readonly blockedRecording: string;
};

const TEMPLATES: Readonly<Record<ConversationPreviewLanguage, Templates>> = {
  fr: {
    screenshot: '{actor} a capturé l’éphémère du {date} à {time}',
    recording: '{actor} a enregistré l’écran pendant l’éphémère du {date} à {time}',
    blockedScreenshot: '{actor} a tenté de capturer un message à vue unique — impossible',
    blockedRecording: '{actor} a tenté d’enregistrer un message à vue unique — impossible',
  },
  en: {
    screenshot: '{actor} took a screenshot of the disappearing message from {date} at {time}',
    recording: '{actor} recorded the screen during the disappearing message from {date} at {time}',
    blockedScreenshot: '{actor} tried to capture a view-once message — not possible',
    blockedRecording: '{actor} tried to record a view-once message — not possible',
  },
  es: {
    screenshot: '{actor} capturó el mensaje efímero del {date} a las {time}',
    recording: '{actor} grabó la pantalla durante el mensaje efímero del {date} a las {time}',
    blockedScreenshot: '{actor} intentó capturar un mensaje de visualización única — no es posible',
    blockedRecording: '{actor} intentó grabar un mensaje de visualización única — no es posible',
  },
  pt: {
    screenshot: '{actor} capturou a mensagem temporária de {date} às {time}',
    recording: '{actor} gravou a tela durante a mensagem temporária de {date} às {time}',
    blockedScreenshot: '{actor} tentou capturar uma mensagem de visualização única — não é possível',
    blockedRecording: '{actor} tentou gravar uma mensagem de visualização única — não é possível',
  },
  de: {
    screenshot: '{actor} hat einen Screenshot der verschwindenden Nachricht vom {date} um {time} gemacht',
    recording: '{actor} hat den Bildschirm während der verschwindenden Nachricht vom {date} um {time} aufgezeichnet',
    blockedScreenshot: '{actor} hat versucht, eine Einmalansicht-Nachricht aufzunehmen — nicht möglich',
    blockedRecording: '{actor} hat versucht, eine Einmalansicht-Nachricht aufzuzeichnen — nicht möglich',
  },
  it: {
    screenshot: '{actor} ha catturato il messaggio effimero del {date} alle {time}',
    recording: '{actor} ha registrato lo schermo durante il messaggio effimero del {date} alle {time}',
    blockedScreenshot: '{actor} ha tentato di catturare un messaggio a visualizzazione singola — impossibile',
    blockedRecording: '{actor} ha tentato di registrare un messaggio a visualizzazione singola — impossibile',
  },
  ar: {
    screenshot: 'التقط {actor} صورة شاشة للرسالة المؤقتة المرسلة بتاريخ {date} الساعة {time}',
    recording: 'سجّل {actor} الشاشة أثناء عرض الرسالة المؤقتة المرسلة بتاريخ {date} الساعة {time}',
    blockedScreenshot: 'حاول {actor} التقاط رسالة تُعرض مرة واحدة — غير ممكن',
    blockedRecording: 'حاول {actor} تسجيل رسالة تُعرض مرة واحدة — غير ممكن',
  },
};

function templateOf(notice: CaptureNoticeMetadata, language: ConversationPreviewLanguage): string {
  const table = TEMPLATES[language];
  if (notice.outcome === 'blocked') {
    return notice.captureKind === 'recording' ? table.blockedRecording : table.blockedScreenshot;
  }
  return notice.captureKind === 'recording' ? table.recording : table.screenshot;
}

function validTimeZone(timeZone: string | null | undefined): string {
  if (!timeZone) return 'UTC';
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return timeZone;
  } catch {
    return 'UTC';
  }
}

function formatSentAt(sentAt: string, language: ConversationPreviewLanguage, timeZone: string): { date: string; time: string } {
  const instant = new Date(sentAt);
  const date = new Intl.DateTimeFormat(language, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone }).format(instant);
  const time = new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit', timeZone }).format(instant);
  return { date, time };
}

type Tally = {
  readonly screenshots: string;
  readonly recordings: string;
  readonly duration: string;
  readonly hour: string;
  readonly minute: string;
  readonly second: string;
  readonly quoted: string;
};

const TALLY: Readonly<Record<ConversationPreviewLanguage, Tally>> = {
  fr: { screenshots: '{n} captures', recordings: '{n} enregistrements', duration: 'durée {d}', hour: 'h', minute: 'min', second: 's', quoted: 'Avis de capture d’écran' },
  en: { screenshots: '{n} screenshots', recordings: '{n} recordings', duration: 'duration {d}', hour: 'h', minute: 'min', second: 's', quoted: 'Screenshot notice' },
  es: { screenshots: '{n} capturas', recordings: '{n} grabaciones', duration: 'duración {d}', hour: 'h', minute: 'min', second: 's', quoted: 'Aviso de captura de pantalla' },
  pt: { screenshots: '{n} capturas', recordings: '{n} gravações', duration: 'duração {d}', hour: 'h', minute: 'min', second: 's', quoted: 'Aviso de captura de tela' },
  de: { screenshots: '{n} Screenshots', recordings: '{n} Aufzeichnungen', duration: 'Dauer {d}', hour: 'h', minute: 'min', second: 's', quoted: 'Screenshot-Hinweis' },
  it: { screenshots: '{n} catture', recordings: '{n} registrazioni', duration: 'durata {d}', hour: 'h', minute: 'min', second: 's', quoted: 'Avviso di cattura dello schermo' },
  ar: { screenshots: '{n} لقطات', recordings: '{n} تسجيلات', duration: 'المدة {d}', hour: 'س', minute: 'د', second: 'ث', quoted: 'إشعار لقطة شاشة' },
};

const twoDigits = (value: number): string => String(value).padStart(2, '0');

/** « 42 s », « 1 min 05 s », « 1 h 02 min 05 s ». */
export function captureDurationText(seconds: number, language: string | null | undefined): string {
  const table = TALLY[normalizeConversationPreviewLanguage(language)];
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h} ${table.hour} ${twoDigits(m)} ${table.minute} ${twoDigits(s)} ${table.second}`;
  if (m > 0) return `${m} ${table.minute} ${twoDigits(s)} ${table.second}`;
  return `${s} ${table.second}`;
}

function tallySuffix(notice: CaptureNoticeMetadata, language: ConversationPreviewLanguage): string {
  const table = TALLY[language];
  const parts = [
    notice.count && notice.count > 1
      ? (notice.captureKind === 'recording' ? table.recordings : table.screenshots).replace('{n}', String(notice.count))
      : null,
    notice.recordedSeconds ? table.duration.replace('{d}', captureDurationText(notice.recordedSeconds, language)) : null,
  ].filter((part): part is string => part !== null);
  return parts.map((part) => ` · ${part}`).join('');
}

/**
 * #18830 — ce qu'une CITATION d'avis de capture dit, à la LECTURE : ni
 * l'acteur, ni le message capturé, ni son heure. Une réponse qui cite un avis
 * part à toute la conversation ; l'avis, lui, n'est remis qu'à son audience.
 */
export function captureNoticeQuotedText(reader: { readonly language: string | null | undefined }): string {
  return TALLY[normalizeConversationPreviewLanguage(reader.language)].quoted;
}

export type CaptureNoticeReader = {
  /** Langue d'interface du lecteur ; hors catalogue ⇒ français. */
  readonly language: string | null | undefined;
  /** Fuseau IANA du lecteur ; absent ou invalide ⇒ UTC. */
  readonly timeZone: string | null | undefined;
};

/** La phrase de l'avis pour UN lecteur — sa langue, son fuseau. Pure. */
export function captureNoticeText(notice: CaptureNoticeMetadata, reader: CaptureNoticeReader): string {
  const language = normalizeConversationPreviewLanguage(reader.language);
  return baseText(notice, language, reader.timeZone) + tallySuffix(notice, language);
}

function baseText(notice: CaptureNoticeMetadata, language: ConversationPreviewLanguage, timeZone: string | null | undefined): string {
  const { date, time } = formatSentAt(notice.sentAt, language, validTimeZone(timeZone));
  const params: Readonly<Record<string, string>> = { actor: captureNoticeActorLabel(notice.actor, language), date, time };
  return templateOf(notice, language).replace(/\{(\w+)\}/g, (_match, token: string) => params[token] ?? '');
}

/**
 * Le texte stocké dans `Message.content` : français, heure en UTC et DITE comme
 * telle — un repli ne peut pas connaître le fuseau de son lecteur, il ne doit
 * donc pas laisser croire qu'il le connaît.
 */
export function captureNoticeFallbackText(notice: CaptureNoticeMetadata): string {
  const text = baseText(notice, 'fr', 'UTC');
  return (notice.outcome === 'blocked' ? text : `${text} (UTC)`) + tallySuffix(notice, 'fr');
}
