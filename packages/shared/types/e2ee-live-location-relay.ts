/**
 * LE CANAL DES POINTS DE POSITION EN DIRECT CHIFFRÉS (#24660, lot 2).
 *
 * Un point de position est chiffré par les Sender Keys de libsignal, sous une
 * distribution renouvelée par époque, jamais par la session par paire : un point
 * qui ne parvient pas à un appareil (client antérieur, hors ligne) ferait sinon
 * avancer son compteur de chaîne, et libsignal refuse un saut de plus de 25 000
 * messages, ce qui casse la session pour de bon (mesuré par l'audit du lot 2).
 *
 * L'appareil émetteur remet donc UN corps (un `SenderKeyMessage`, base64) avec la
 * liste EXACTE des appareils destinataires (Sesame : la passerelle la confronte à
 * l'annuaire de la conversation). La passerelle ne range rien : elle émet le
 * corps en temps réel (`e2ee:live-location-point`) vers la room de chaque
 * appareil admis qui déclare `live-location-v1`. Pas de réveil, pas d'identifiant
 * servi, rien à lister ni à accuser.
 *
 * La clé de chaque époque (`SenderKeyDistributionMessage`) voyage, elle, par un
 * signal RANGÉ ordinaire : c'est le seul passage du partage par la session par
 * paire, quelques messages par partage.
 */
import { z } from 'zod';
import { LIBSIGNAL_PROTOCOL, e2eeDeviceIdSchema, e2eeRegistrationIdSchema, type E2EEDevicesMismatch } from './e2ee-directory.js';

/** La route de secours, sous `/api/v1` (le transport nominal est la socket). */
export const E2EE_LIVE_LOCATION_POINT_ROUTE = '/e2ee/conversations/:conversationId/live-location/points' as const;

/** La route qui dit au client ce que ce relais sait faire, lue avant d'offrir le partage. */
export const E2EE_RELAY_FEATURES_ROUTE = '/e2ee/relay-features' as const;

/**
 * La capacité d'un appareil qui SAIT lire un point de position chiffré : seul un
 * tel appareil reçoit `e2ee:live-location-point`. Aucun client publié avant
 * #24660 ne la déclare.
 */
export const E2EE_LIVE_LOCATION_CAPABILITY = 'live-location-v1' as const;

/**
 * Le clair d'un point est rempli à ce palier UNIQUE (octets) avant chiffrement :
 * la taille ne dit pas quels champs facultatifs (`device`, vitesse…) il porte.
 */
export const E2EE_LIVE_LOCATION_POINT_PADDED_BYTES = 512;

/**
 * Le plus long corps admis, en caractères base64 : une borne de LECTURE, posée
 * avant tout décodage, au-dessus du plus long corps scellé (672 octets, soit
 * 896 caractères). La forme elle-même est jugée par `isSealedLiveLocationPoint`.
 */
export const E2EE_LIVE_LOCATION_POINT_BODY_MAX = 1024;

/**
 * L'octet de tête d'un `SenderKeyMessage` libsignal (version 3 dans les deux
 * quartets). Un corps qui ne commence pas par lui n'a pas été scellé par une
 * Sender Key : la passerelle le refuse plutôt que de relayer un clair (#24660).
 */
export const E2EE_LIVE_LOCATION_POINT_VERSION_BYTE = 0x33;

/**
 * La fenêtre de taille, en OCTETS décodés, d'un point scellé. Le clair rempli à
 * 512 octets devient 528 sous AES-CBC (un bloc de bourrage), auxquels s'ajoutent
 * l'octet de version, l'en-tête protobuf (distribution, chaîne, itération) et
 * la signature XEdDSA de 64 octets : 622 à 623 octets mesurés sur 300 scellés
 * (libsignal 0.106.2). La fenêtre laisse 30 octets de jeu de part et d'autre de
 * la mesure, pour une évolution de l'en-tête, et refuse tout ce qui n'a pas été
 * rempli au palier : la taille ne dit pas quels champs le point porte.
 */
export const E2EE_LIVE_LOCATION_POINT_SEALED_BYTES = {
  min: E2EE_LIVE_LOCATION_POINT_PADDED_BYTES + 80,
  max: E2EE_LIVE_LOCATION_POINT_PADDED_BYTES + 160,
} as const;

/** Le plus grand nombre d'appareils destinataires d'un point. */
export const E2EE_LIVE_LOCATION_POINT_RECIPIENTS_MAX = 32;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** La longueur décodée d'un base64 bien formé, sans le décoder (isomorphe : ni `Buffer` ni `atob`). */
function decodedByteLength(body: string): number {
  const padding = body.endsWith('==') ? 2 : body.endsWith('=') ? 1 : 0;
  return (body.length / 4) * 3 - padding;
}

/** Le premier octet décodé, lu sur les deux premiers caractères. */
function firstDecodedByte(body: string): number {
  return (BASE64_ALPHABET.indexOf(body.charAt(0)) << 2) | (BASE64_ALPHABET.indexOf(body.charAt(1)) >> 4);
}

/** Vrai d'un corps qui a la forme d'un `SenderKeyMessage` rempli au palier. */
export function isSealedLiveLocationPoint(body: string): boolean {
  if (body.length % 4 !== 0 || !BASE64.test(body)) return false;
  const bytes = decodedByteLength(body);
  const { min, max } = E2EE_LIVE_LOCATION_POINT_SEALED_BYTES;
  return bytes >= min && bytes <= max && firstDecodedByte(body) === E2EE_LIVE_LOCATION_POINT_VERSION_BYTE;
}

const objectId = z.string().regex(/^[a-f0-9]{24}$/, 'identifiant attendu');

export const e2eeLiveLocationRecipientSchema = z.object({
  userId: objectId,
  deviceId: e2eeDeviceIdSchema,
  registrationId: e2eeRegistrationIdSchema,
});

export type E2EELiveLocationRecipient = z.infer<typeof e2eeLiveLocationRecipientSchema>;

/** Un envoi de point : un corps, la liste exacte des appareils, mes appareils non approuvés (Sesame). */
export const e2eeLiveLocationPointRequestSchema = z.object({
  protocol: z.literal(LIBSIGNAL_PROTOCOL),
  senderDeviceId: e2eeDeviceIdSchema,
  body: z
    .string()
    .max(E2EE_LIVE_LOCATION_POINT_BODY_MAX)
    .refine(isSealedLiveLocationPoint, 'SenderKeyMessage scellé au palier attendu'),
  recipients: z.array(e2eeLiveLocationRecipientSchema).min(1).max(E2EE_LIVE_LOCATION_POINT_RECIPIENTS_MAX),
  unapprovedOwnDevices: z.array(e2eeDeviceIdSchema).max(E2EE_LIVE_LOCATION_POINT_RECIPIENTS_MAX).default([]),
});

export type E2EELiveLocationPointRequest = z.infer<typeof e2eeLiveLocationPointRequestSchema>;

/** L'événement socket : la même charge, plus la conversation. */
export const e2eeLiveLocationPointSocketPayloadSchema = e2eeLiveLocationPointRequestSchema.extend({
  conversationId: objectId,
});

export type E2EELiveLocationPointSocketPayload = z.infer<typeof e2eeLiveLocationPointSocketPayloadSchema>;

/**
 * Ce que la route et l'accusé rendent : le nombre d'appareils ADRESSÉS, jamais
 * celui des remises (il dirait quels appareils déclarent quoi, ou sont en ligne).
 */
export type E2EELiveLocationPointResponse = {
  readonly recipients: number;
};

export type E2EELiveLocationPointAck = {
  readonly success: boolean;
  readonly data?: E2EELiveLocationPointResponse;
  readonly error?: string;
  readonly code?: string;
} & Partial<E2EEDevicesMismatch>;

/**
 * Ce qu'un appareil reçoit : le corps, son émetteur, l'heure du relais. Sans
 * identifiant : rien n'est rangé, donc rien ne se relit ni ne s'accuse.
 */
export type E2EELiveLocationPointServed = {
  readonly conversationId: string;
  readonly senderUserId: string;
  readonly senderDeviceId: number;
  readonly body: string;
  readonly relayedAt: string;
};

/**
 * Ce que ce relais sait faire. Une passerelle antérieure rend 404 : le client
 * masque alors le partage en direct dans une conversation chiffrée.
 */
export type E2EERelayFeatures = {
  readonly liveLocationPoints: 1;
};

export const E2EE_RELAY_FEATURES: E2EERelayFeatures = { liveLocationPoints: 1 };
