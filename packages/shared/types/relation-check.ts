/**
 * « TU VAS BIEN ? » et « DISPO POUR UN APPEL ? » — demander à un ami, d'un geste (#25268).
 *
 * Modèle : « Tu es où ? » (`./location-ask.ts`). Le demandeur est NOMMÉ ; le sollicité répond
 * d'un geste, depuis l'action de sa notification ou depuis l'app. Ignorer ou laisser expirer
 * n'envoie rien.
 *
 * - `wellbeing` : la seule réponse est `fine` (« Je vais bien »). Arrêter un Bring qu'on reçoit
 *   la rend aussi à celui qui l'a sonné, sans demande (`via: 'bring'`).
 * - `call` : `available` (« Oui, je suis dispo ») ou `not-now`. Appeler directement le
 *   demandeur est un geste du CLIENT, qui répond aussi `available`.
 *
 * 1. `POST /api/v1/relations/:userId/check/ask` {@link RelationCheckAskBody} → {@link RelationCheckAskAck} ;
 *    le sollicité reçoit la notification {@link RELATION_CHECK_NOTIFICATION_TYPES} `.ask` ;
 * 2. `POST /api/v1/relations/checks/:askId/answer` {@link RelationCheckAnswerBody} → {@link RelationCheckAnswerAck} ;
 *    le demandeur reçoit la notification `.answered`, la réponse dans ses métadonnées.
 *
 * Aucun événement socket neuf : `notification:new` porte déjà les deux notifications en direct.
 * Les schémas MONTANTS sont stricts ; rien d'existant ne change de forme (#9223).
 */
import { z } from 'zod';

export const RELATION_CHECK_KINDS = ['wellbeing', 'call'] as const;
export type RelationCheckKind = (typeof RELATION_CHECK_KINDS)[number];

export const RELATION_CHECK_ANSWERS = {
  wellbeing: ['fine'],
  call: ['available', 'not-now'],
} as const satisfies Record<RelationCheckKind, readonly string[]>;
export type RelationCheckAnswer = (typeof RELATION_CHECK_ANSWERS)[RelationCheckKind][number];

/** D'où vient une réponse « Je vais bien » : une demande, ou un Bring arrêté par son destinataire. */
export type RelationCheckAnswerVia = 'ask' | 'bring';

export const WELLBEING_ASK_NOTIFICATION_TYPE = 'wellbeing_ask' as const;
export const WELLBEING_ANSWERED_NOTIFICATION_TYPE = 'wellbeing_answered' as const;
export const CALL_ASK_NOTIFICATION_TYPE = 'call_ask' as const;
export const CALL_ASK_ANSWERED_NOTIFICATION_TYPE = 'call_ask_answered' as const;

export const RELATION_CHECK_NOTIFICATION_TYPES = {
  wellbeing: { ask: WELLBEING_ASK_NOTIFICATION_TYPE, answered: WELLBEING_ANSWERED_NOTIFICATION_TYPE },
  call: { ask: CALL_ASK_NOTIFICATION_TYPE, answered: CALL_ASK_ANSWERED_NOTIFICATION_TYPE },
} as const satisfies Record<RelationCheckKind, { readonly ask: string; readonly answered: string }>;

/** Les catégories à boutons que l'iPhone déclare : « Je vais bien » ; « Oui, dispo » · « Appeler » · « Pas maintenant ». */
export const WELLBEING_ASK_NOTIFICATION_CATEGORY = 'MEESHY_WELLBEING_ASK' as const;
export const CALL_ASK_NOTIFICATION_CATEGORY = 'MEESHY_CALL_ASK' as const;

/** Une demande par paire et par type toutes les 10 minutes : on demande, on ne harcèle pas. */
export const RELATION_CHECK_WINDOW_MINUTES = 10;

/** Une demande vit une heure, puis répondre rend `RELATION_CHECK_GONE`. */
export const RELATION_CHECK_TTL_SECONDS = 60 * 60;

/** Expirée, déjà répondue, ou pas la mienne : rien à rejouer. */
export const RELATION_CHECK_GONE = 'RELATION_CHECK_GONE' as const;

export const RELATION_CHECK_ERROR_CODES = {
  INVALID: 'RELATION_CHECK_INVALID',
  /** La loi de la paire refuse : la même réponse pour tout refus, aucun motif. */
  FORBIDDEN: 'RELATION_CHECK_FORBIDDEN',
  TOO_SOON: 'RELATION_CHECK_TOO_SOON',
  GONE: RELATION_CHECK_GONE,
} as const;
export type RelationCheckErrorCode = (typeof RELATION_CHECK_ERROR_CODES)[keyof typeof RELATION_CHECK_ERROR_CODES];

const askId = z.string().regex(/^[0-9a-f]{32}$/i);

export const relationCheckAskBodySchema = z.object({ kind: z.enum(RELATION_CHECK_KINDS) }).strict();
export type RelationCheckAskBody = z.infer<typeof relationCheckAskBodySchema>;

/** La réponse doit appartenir au type de la demande : le serveur la confronte à la demande relue. */
export const relationCheckAnswerBodySchema = z
  .object({ answer: z.enum(['fine', 'available', 'not-now']) })
  .strict();
export type RelationCheckAnswerBody = z.infer<typeof relationCheckAnswerBodySchema>;

export const relationCheckAskIdSchema = askId;

export function isRelationCheckAnswerOf(kind: RelationCheckKind, answer: string): answer is RelationCheckAnswer {
  return (RELATION_CHECK_ANSWERS[kind] as readonly string[]).includes(answer);
}

/** L'accusé de la demande. La même réponse part quand le sollicité a coupé ces demandes : pas d'oracle. */
export type RelationCheckAskAck = {
  readonly askId: string;
  readonly kind: RelationCheckKind;
  readonly askedAt: string;
};

export type RelationCheckAnswerAck = {
  readonly kind: RelationCheckKind;
  readonly answer: RelationCheckAnswer;
  readonly answeredAt: string;
};
