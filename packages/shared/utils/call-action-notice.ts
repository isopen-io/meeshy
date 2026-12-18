/**
 * L'AVIS D'UNE ACTION FAITE PENDANT UN APPEL (#24124) — « Karim a fait une
 * capture d'écran de l'appel », « Karim a partagé son écran ».
 *
 * Même contrat que les autres avis du fil (`capture-notice.ts`,
 * `conversation-notice.ts`) : le sens voyage dans `Message.metadata`, la phrase
 * se compose CHEZ LE LECTEUR dans sa langue ({@link callActionNoticeText}), et
 * `content` n'est qu'un repli français ({@link callActionNoticeFallbackText})
 * pour les clients antérieurs à ce `kind`.
 *
 * L'avis ne porte AUCUN contenu de l'appel : l'acteur, l'action, l'identifiant
 * de l'appel. Il est donc admis tel quel dans une conversation chiffrée de bout
 * en bout.
 *
 * La capture d'écran (une image) et l'enregistrement d'écran (une vidéo) sont
 * deux actions DISTINCTES, dites par deux phrases qui ne se confondent dans
 * aucune langue (#24123).
 *
 * Chaque action s'écrit à chaque fois qu'elle se produit, son arrêt compris ;
 * la ré-annonce d'un partage déjà en cours est écartée en amont, par le journal
 * de l'appel. Le micro et la caméra n'entrent pas ici : ils ne vont qu'au
 * journal de l'appel (#24130, directive du porteur du 2026-12-16).
 */

import { sanitizeNoticeName } from './capture-notice.js';
import { parseNoticeActor, type NoticeActor } from './conversation-notice.js';
import { normalizeConversationPreviewLanguage, type ConversationPreviewLanguage } from './conversation-preview-strings.js';

export const CALL_ACTION_NOTICE_KIND = 'call-action' as const;

/**
 * Une réaction envoyée pendant l'appel n'est PAS un avis : c'est un message
 * SIMPLE de son auteur, dont le contenu est l'emoji (#24124). Ce marqueur, posé
 * dans `metadata.kind`, dit seulement d'où il vient.
 */
export const CALL_REACTION_MESSAGE_KIND = 'call-reaction' as const;

export const CALL_ACTIONS = [
  'screenshot',
  'screen-recording',
  'screen-recording-stopped',
  'screen-share',
  'screen-share-stopped',
  'call-recording-started',
  'call-recording-stopped',
] as const;

export type CallAction = (typeof CALL_ACTIONS)[number];

export type CallActionNoticeMetadata = {
  readonly kind: typeof CALL_ACTION_NOTICE_KIND;
  /** Celui qui a fait l'action — l'auteur de l'avis. */
  readonly actor: NoticeActor;
  readonly action: CallAction;
  readonly callId: string;
};

export const isCallAction = (value: unknown): value is CallAction =>
  typeof value === 'string' && (CALL_ACTIONS as readonly string[]).includes(value);

/** La SEULE fabrique de la métadonnée : le nom s'y nettoie une fois pour toutes. */
export function callActionNoticeMetadata(input: {
  readonly actor: NoticeActor;
  readonly action: CallAction;
  readonly callId: string;
}): CallActionNoticeMetadata {
  return {
    kind: CALL_ACTION_NOTICE_KIND,
    actor: { participantId: input.actor.participantId, displayName: sanitizeNoticeName(input.actor.displayName) },
    action: input.action,
    callId: input.callId,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Lit `Message.metadata` comme un avis d'action d'appel, ou rend `null`. Valide, ne caste pas. */
export function parseCallActionNotice(metadata: unknown): CallActionNoticeMetadata | null {
  const raw = asRecord(metadata);
  if (!raw || raw.kind !== CALL_ACTION_NOTICE_KIND) return null;
  const actor = parseNoticeActor(raw.actor);
  if (!actor || !isCallAction(raw.action)) return null;
  if (typeof raw.callId !== 'string' || raw.callId === '') return null;
  return { kind: CALL_ACTION_NOTICE_KIND, actor, action: raw.action, callId: raw.callId };
}

const TEMPLATES: Readonly<Record<ConversationPreviewLanguage, Readonly<Record<CallAction, string>>>> = {
  fr: {
    screenshot: '{actor} a fait une capture d’écran de l’appel',
    'screen-recording': '{actor} a lancé un enregistrement d’écran de l’appel',
    'screen-recording-stopped': '{actor} a arrêté l’enregistrement d’écran de l’appel',
    'screen-share': '{actor} a partagé son écran',
    'screen-share-stopped': '{actor} a arrêté le partage d’écran',
    'call-recording-started': '{actor} a lancé l’enregistrement de l’appel',
    'call-recording-stopped': '{actor} a arrêté l’enregistrement de l’appel',
  },
  en: {
    screenshot: '{actor} took a screenshot of the call',
    'screen-recording': '{actor} started a screen recording of the call',
    'screen-recording-stopped': '{actor} stopped the screen recording of the call',
    'screen-share': '{actor} shared their screen',
    'screen-share-stopped': '{actor} stopped sharing their screen',
    'call-recording-started': '{actor} started recording the call',
    'call-recording-stopped': '{actor} stopped recording the call',
  },
  es: {
    screenshot: '{actor} hizo una captura de pantalla de la llamada',
    'screen-recording': '{actor} inició una grabación de pantalla de la llamada',
    'screen-recording-stopped': '{actor} detuvo la grabación de pantalla de la llamada',
    'screen-share': '{actor} compartió su pantalla',
    'screen-share-stopped': '{actor} dejó de compartir su pantalla',
    'call-recording-started': '{actor} empezó a grabar la llamada',
    'call-recording-stopped': '{actor} dejó de grabar la llamada',
  },
  pt: {
    screenshot: '{actor} fez uma captura de tela da chamada',
    'screen-recording': '{actor} iniciou uma gravação de tela da chamada',
    'screen-recording-stopped': '{actor} parou a gravação de tela da chamada',
    'screen-share': '{actor} compartilhou a tela',
    'screen-share-stopped': '{actor} parou de compartilhar a tela',
    'call-recording-started': '{actor} começou a gravar a chamada',
    'call-recording-stopped': '{actor} parou de gravar a chamada',
  },
  de: {
    screenshot: '{actor} hat einen Screenshot des Anrufs gemacht',
    'screen-recording': '{actor} hat eine Bildschirmaufnahme des Anrufs gestartet',
    'screen-recording-stopped': '{actor} hat die Bildschirmaufnahme des Anrufs beendet',
    'screen-share': '{actor} hat den Bildschirm geteilt',
    'screen-share-stopped': '{actor} hat die Bildschirmfreigabe beendet',
    'call-recording-started': '{actor} hat die Aufzeichnung des Anrufs gestartet',
    'call-recording-stopped': '{actor} hat die Aufzeichnung des Anrufs beendet',
  },
  it: {
    screenshot: '{actor} ha fatto uno screenshot della chiamata',
    'screen-recording': '{actor} ha avviato una registrazione dello schermo della chiamata',
    'screen-recording-stopped': '{actor} ha interrotto la registrazione dello schermo della chiamata',
    'screen-share': '{actor} ha condiviso lo schermo',
    'screen-share-stopped': '{actor} ha interrotto la condivisione dello schermo',
    'call-recording-started': '{actor} ha avviato la registrazione della chiamata',
    'call-recording-stopped': '{actor} ha interrotto la registrazione della chiamata',
  },
  ar: {
    screenshot: 'التقط {actor} لقطة شاشة للمكالمة',
    'screen-recording': 'بدأ {actor} تسجيل شاشة المكالمة',
    'screen-recording-stopped': 'أوقف {actor} تسجيل شاشة المكالمة',
    'screen-share': 'شارك {actor} شاشته',
    'screen-share-stopped': 'أوقف {actor} مشاركة شاشته',
    'call-recording-started': 'بدأ {actor} تسجيل المكالمة',
    'call-recording-stopped': 'أوقف {actor} تسجيل المكالمة',
  },
};

/** La phrase de l'avis pour UN lecteur, dans sa langue ; hors catalogue ⇒ français. Pure. */
export function callActionNoticeText(notice: CallActionNoticeMetadata, language: string | null | undefined): string {
  const template = TEMPLATES[normalizeConversationPreviewLanguage(language)][notice.action];
  return template.replace('{actor}', sanitizeNoticeName(notice.actor.displayName));
}

/** Le texte stocké dans `Message.content`, pour les clients qui ne connaissent pas ce `kind`. */
export function callActionNoticeFallbackText(notice: CallActionNoticeMetadata): string {
  return callActionNoticeText(notice, 'fr');
}
