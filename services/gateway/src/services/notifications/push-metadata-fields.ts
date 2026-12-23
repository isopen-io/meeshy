/**
 * Lit une clé de metadata comme chaîne non vide pour le payload push (les
 * `data` APNs/FCM ne transportent que des chaînes). Retourne `''` quand la clé
 * est absente, nulle ou vide — ce que le client interprète comme « pas de
 * valeur » (`NotificationPayload` mappe la chaîne vide vers `nil`).
 */
export function pickMetadataString(metadata: unknown, key: string): string {
  if (!metadata || typeof metadata !== 'object' || !(key in metadata)) return '';
  const value = (metadata as Record<string, unknown>)[key];
  return value == null ? '' : String(value);
}

/**
 * L'alerte de proximité entre Sangs (`blood_proximity`, #20540) : `userId` est l'AUTRE Sang, que le
 * client ouvre sur la carte. Une identité, pas un contenu : elle voyage hors de `showPreview`, comme
 * `senderId`. La distance reste dans le corps ; aucune coordonnée n'existe dans la charge.
 */
export function bloodProximityPushFields(params: { readonly type: string; readonly metadata: unknown }): Record<string, string> {
  if (params.type !== 'blood_proximity') return {};
  const userId = pickMetadataString(params.metadata, 'userId');
  return userId === '' ? {} : { userId };
}

/** Les clés `data` que le TYPE tire de ses métadonnées : une seule entrée pour `NotificationService`. */
export function metadataPushFields(params: { readonly type: string; readonly metadata: unknown; readonly showPreview: boolean }): Record<string, string> {
  return { ...contentRemovedPushFields(params), ...bloodProximityPushFields(params), ...batteryAskPushFields(params), ...locationAskPushFields(params), ...relationCheckPushFields(params) };
}

/**
 * Le retrait d'un contenu (`content_removed`, #11149 / #11158) : `contentType`
 * et `contentId` routent le tap ; le MOTIF est du contenu et suit `showPreview`.
 * Clés absentes (jamais `''`) hors de ce type ou sans valeur.
 */
export function contentRemovedPushFields(params: { readonly type: string; readonly metadata: unknown; readonly showPreview: boolean }): Record<string, string> {
  if (params.type !== 'content_removed') return {};
  const fields = {
    contentType: pickMetadataString(params.metadata, 'contentType'),
    contentId: pickMetadataString(params.metadata, 'contentId'),
    reason: params.showPreview ? pickMetadataString(params.metadata, 'reason') : '',
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== ''));
}

/**
 * « Tu as la charge ? » (`device_battery_ask`) : les actions Oui / Non de la notification
 * répondent à `askId`, et la modale pose le niveau du DEMANDEUR (`userId`) sur son avatar.
 * Ni l'un ni l'autre n'est du contenu de message : ils voyagent hors de `showPreview`, sans
 * quoi une notification en mode privé n'aurait plus d'actions.
 */
export function batteryAskPushFields(params: { readonly type: string; readonly metadata: unknown }): Record<string, string> {
  if (params.type !== 'device_battery_ask') return {};
  const fields = {
    askId: pickMetadataString(params.metadata, 'askId'),
    userId: pickMetadataString(params.metadata, 'userId'),
    askerLevel: pickMetadataString(params.metadata, 'level'),
    askerCharging: pickMetadataString(params.metadata, 'charging'),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== ''));
}

/**
 * « Tu es où ? » (`location_ask`, `location_ask_answered`, #23174) : les actions Oui / Non répondent
 * à `askId`, et `userId` nomme l'autre personne (le demandeur, ou celui qui a répondu) pour ouvrir sa
 * carte. Des identités, jamais un contenu — et AUCUNE coordonnée : elles voyagent hors de `showPreview`.
 */
export function locationAskPushFields(params: { readonly type: string; readonly metadata: unknown }): Record<string, string> {
  if (params.type !== 'location_ask' && params.type !== 'location_ask_answered') return {};
  const fields = {
    askId: params.type === 'location_ask' ? pickMetadataString(params.metadata, 'askId') : '',
    userId: pickMetadataString(params.metadata, 'userId'),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== ''));
}

const RELATION_CHECK_TYPES: ReadonlySet<string> = new Set(['wellbeing_ask', 'wellbeing_answered', 'call_ask', 'call_ask_answered']);

/**
 * « Tu vas bien ? » et « Dispo pour un appel ? » (#25268) : les boutons répondent à `askId` (la
 * demande seulement), `userId` nomme l'autre personne — « Appeler » l'appelle, le toucher ouvre sa
 * carte —, `checkKind` dit ce qui est demandé. Des identités et des mots du contrat : ils voyagent hors
 * de `showPreview`, sans quoi une notification en mode privé n'aurait plus de boutons. La RÉPONSE
 * (`checkAnswer`, et `bringReply` pour un Bring, #26042) est un contenu — « je vais bien », « pas maintenant » — et suit `showPreview`.
 */
export function relationCheckPushFields(params: { readonly type: string; readonly metadata: unknown; readonly showPreview: boolean }): Record<string, string> {
  if (!RELATION_CHECK_TYPES.has(params.type)) return {};
  const isAsk = params.type === 'wellbeing_ask' || params.type === 'call_ask';
  const fields = {
    askId: isAsk ? pickMetadataString(params.metadata, 'askId') : '',
    userId: pickMetadataString(params.metadata, 'userId'),
    checkKind: pickMetadataString(params.metadata, 'kind'),
    checkAnswer: isAsk || !params.showPreview ? '' : pickMetadataString(params.metadata, 'answer'),
    bringReply: isAsk || !params.showPreview ? '' : pickMetadataString(params.metadata, 'reply'),
    checkVia: isAsk ? '' : pickMetadataString(params.metadata, 'via'),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== ''));
}
