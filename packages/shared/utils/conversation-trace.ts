/**
 * LA TRACE D'UN REGARD (#26335) — « Awa (@awa) a épié la conversation · 3 fois »,
 * « Kofi (@kofi) a fait une capture d'écran », « Bob (invité) a enregistré l'écran ».
 *
 * Une ligne du fil au nom de la personne, une par personne et par geste : elle
 * se met à jour sous le MÊME identifiant quand le geste se répète. Même contrat
 * que les autres avis (`capture-notice.ts`, `call-action-notice.ts`) : le sens
 * voyage dans `Message.metadata`, la phrase se compose CHEZ LE LECTEUR dans sa
 * langue ({@link conversationTraceText}), et `content` n'est qu'un repli
 * français pour les clients antérieurs à ce `kind`.
 *
 * Elle ne nomme ni ne date aucun message : l'acteur, le geste, un nombre. Elle
 * est donc admise telle quelle dans une conversation chiffrée de bout en bout.
 * La capture d'un contenu qui DISPARAÎT garde son avis à elle, qui le nomme et
 * n'a pas la même audience (`capture-notice.ts`).
 */

import { captureNoticeActorLabel, parseCaptureNoticeActor, sanitizedNoticeActor, type CaptureNoticeActor } from './capture-notice.js';
import { normalizeConversationPreviewLanguage, type ConversationPreviewLanguage } from './conversation-preview-strings.js';

export const CONVERSATION_TRACE_KIND = 'conversation-trace' as const;

/** Épier, capturer, enregistrer : les deux derniers sont les `ContentCaptureKind`. */
export const CONVERSATION_TRACE_ACTIONS = ['peek', 'screenshot', 'recording'] as const;
export type ConversationTraceAction = (typeof CONVERSATION_TRACE_ACTIONS)[number];

/** Au-delà, le nombre ne monte plus : la ligne a dit ce qu'elle avait à dire. */
export const CONVERSATION_TRACE_MAX_COUNT = 999;

/** L'acteur d'un avis de capture, avec sa loi : « Awa (@awa) » pour un inscrit, « Bob (invité) » pour un invité. */
export type ConversationTraceActor = CaptureNoticeActor;

export type ConversationTraceMetadata = {
  readonly kind: typeof CONVERSATION_TRACE_KIND;
  readonly actor: ConversationTraceActor;
  readonly action: ConversationTraceAction;
  /** Combien de fois ; absent = une. */
  readonly count?: number;
};

const repeated = (count: unknown): Pick<ConversationTraceMetadata, 'count'> =>
  typeof count === 'number' && Number.isInteger(count) && count > 1 ? { count: Math.min(count, CONVERSATION_TRACE_MAX_COUNT) } : {};

/** La SEULE fabrique de la métadonnée : le nom s'y nettoie, le nombre s'y borne. */
export function conversationTraceMetadata(input: {
  readonly actor: ConversationTraceActor;
  readonly action: ConversationTraceAction;
  readonly count?: number;
}): ConversationTraceMetadata {
  return {
    kind: CONVERSATION_TRACE_KIND,
    actor: sanitizedNoticeActor(input.actor),
    action: input.action,
    ...repeated(input.count),
  };
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const isTraceAction = (value: unknown): value is ConversationTraceAction =>
  typeof value === 'string' && (CONVERSATION_TRACE_ACTIONS as readonly string[]).includes(value);

/** Lit `Message.metadata` comme une trace, ou rend `null`. Valide, ne caste pas. */
export function parseConversationTrace(metadata: unknown): ConversationTraceMetadata | null {
  const raw = asRecord(metadata);
  if (!raw || raw.kind !== CONVERSATION_TRACE_KIND || !isTraceAction(raw.action)) return null;
  const actor = parseCaptureNoticeActor(raw.actor);
  return actor && { kind: CONVERSATION_TRACE_KIND, actor, action: raw.action, ...repeated(raw.count) };
}

type Phrases = Readonly<Record<ConversationTraceAction, string>> & { readonly times: (count: number) => string };

/** L'arabe compte au duel (deux), au pluriel (3 à 10 dans la centaine), puis au singulier. */
const arabicTimes = (count: number): string => {
  if (count === 2) return 'مرتين';
  const withinHundred = count % 100;
  return withinHundred >= 3 && withinHundred <= 10 ? `${count} مرات` : `${count} مرة`;
};

const PHRASES: Readonly<Record<ConversationPreviewLanguage, Phrases>> = {
  fr: {
    peek: '{actor} a épié la conversation',
    screenshot: '{actor} a fait une capture d’écran',
    recording: '{actor} a enregistré l’écran',
    times: (count) => `${count} fois`,
  },
  en: {
    peek: '{actor} peeked at the conversation',
    screenshot: '{actor} took a screenshot',
    recording: '{actor} recorded the screen',
    times: (count) => `${count} times`,
  },
  es: {
    peek: '{actor} espió la conversación',
    screenshot: '{actor} hizo una captura de pantalla',
    recording: '{actor} grabó la pantalla',
    times: (count) => `${count} veces`,
  },
  pt: {
    peek: '{actor} espiou a conversa',
    screenshot: '{actor} fez uma captura de tela',
    recording: '{actor} gravou a tela',
    times: (count) => `${count} vezes`,
  },
  de: {
    peek: '{actor} hat in die Unterhaltung gespäht',
    screenshot: '{actor} hat einen Screenshot gemacht',
    recording: '{actor} hat den Bildschirm aufgezeichnet',
    times: (count) => `${count}-mal`,
  },
  it: {
    peek: '{actor} ha sbirciato la conversazione',
    screenshot: '{actor} ha fatto uno screenshot',
    recording: '{actor} ha registrato lo schermo',
    times: (count) => `${count} volte`,
  },
  ar: {
    peek: 'استرق {actor} النظر إلى المحادثة',
    screenshot: 'التقط {actor} لقطة شاشة',
    recording: 'سجّل {actor} الشاشة',
    times: arabicTimes,
  },
};

/** La phrase de la trace pour UN lecteur, dans sa langue ; hors catalogue ⇒ français. Pure. */
export function conversationTraceText(trace: ConversationTraceMetadata, language: string | null | undefined): string {
  const spoken = normalizeConversationPreviewLanguage(language);
  const phrases = PHRASES[spoken];
  const line = phrases[trace.action].replace('{actor}', () => captureNoticeActorLabel(trace.actor, spoken));
  return trace.count === undefined ? line : `${line} · ${phrases.times(trace.count)}`;
}

/** Le texte stocké dans `Message.content`, pour les clients qui ne connaissent pas ce `kind`. */
export const conversationTraceFallbackText = (trace: ConversationTraceMetadata): string => conversationTraceText(trace, 'fr');
