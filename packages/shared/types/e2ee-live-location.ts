/**
 * LA POSITION EN DIRECT CHIFFRÉE (#24660, lots 1 et 3a) — les trois SIGNAUX d'un
 * partage dans une conversation `e2ee` : `live-location-point`,
 * `live-location-stop` et `live-location-key`.
 *
 * Un point est scellé par la Sender Key de son ÉPOQUE (libsignal), rempli au
 * palier unique de 512 octets, et relayé sans être rangé
 * (`e2ee-live-location-relay.ts`) : la passerelle ne relaie qu'un chiffré opaque
 * et ne range aucune coordonnée. L'arrêt et la clé d'époque partent par la
 * session par paire, une enveloppe par appareil (Sesame), rangés. Un point SE
 * DÉCRIT LUI-MÊME (`shareId`, `startedAt`, `expiresAt`) : un appareil ajouté en
 * cours de partage l'affiche sans la carte, dès qu'il a reçu la clé d'époque.
 *
 * Ces trois actions restent HORS de `e2eeSignalV1Schema` tant que les trois
 * clients ne les lisent pas : `readE2EESignal` les rend `unknown-kind`, ce
 * qu'un lecteur antérieur fait aussi — il règle le signal sans l'afficher, et
 * son en-tête ne garde aucune coordonnée. `openE2EELiveLocationSignal` est le
 * lecteur qui les connaît. Les vecteurs vivent à part
 * (`fixtures/e2ee-signal/live-location.vectors.json`) : `signal.vectors.json`
 * reste identique à l'octet, ses rejeux Swift, Android et web n'en savent rien.
 *
 * Bornes : latitude dans [-90, 90], longitude dans [-180, 180], `expiresAt`
 * après `startedAt` et au plus 480 minutes plus tard, `sentAt` dans la fenêtre
 * (à une minute près). Un point hors contrat est REFUSÉ entier (fail-closed) : le
 * serveur ne le voit pas, c'est au destinataire de le juger. L'état du téléphone
 * (batterie au palier de 5 %, charge, réseau) est lu champ par champ : un champ
 * hors contrat tombe seul, la position reste. L'encodeur, lui, refuse tout champ
 * hors contrat.
 */
import { z } from 'zod';

import {
  e2eeCanonicalJson,
  e2eeSignalHeaderV1Schema,
  openE2EEPlaintext,
  type E2EEEnvelopeOrigin,
  type E2EEOpening,
  type E2EEPlaintext,
} from './e2ee-content.js';
import { E2EE_LIVE_LOCATION_CLOCK_TOLERANCE_MS, e2eeLiveLocationShareIdSchema } from './e2ee-live-location-card.js';
import { E2EE_LIVE_LOCATION_POINT_PADDED_BYTES } from './e2ee-live-location-relay.js';
import { isCanonicalBase64, isSenderKeyWireBase64 } from './e2ee-sender-key-wire.js';
import { MESSAGE_LIVE_LOCATION_MAX_MINUTES } from './message-live-location.js';
import { LIVE_DEVICE_NETWORKS } from './socketio-events/location.js';

export const E2EE_LIVE_LOCATION_KINDS = ['live-location-point', 'live-location-stop', 'live-location-key'] as const;

export type E2EELiveLocationKind = (typeof E2EE_LIVE_LOCATION_KINDS)[number];

/** La plus longue fenêtre d'un partage, en millisecondes : celle de la position en direct en clair. */
export const E2EE_LIVE_LOCATION_MAX_WINDOW_MS = MESSAGE_LIVE_LOCATION_MAX_MINUTES * 60_000;

/** Le palier de la batterie publiée : jamais au pourcent (#23812). */
export const E2EE_LIVE_LOCATION_BATTERY_STEP = 5;

const epochMs = z.number().int().min(0);

const deviceSchema = z.object({
  battery: z.number().int().min(0).max(100).multipleOf(E2EE_LIVE_LOCATION_BATTERY_STEP).optional(),
  charging: z.boolean().optional(),
  network: z.enum(LIVE_DEVICE_NETWORKS).optional(),
});

const header = e2eeSignalHeaderV1Schema.omit({ kind: true });

type Window = { readonly startedAt: number; readonly expiresAt: number; readonly sentAt: number };

const windowHolds = (window: Window): boolean =>
  window.expiresAt > window.startedAt && window.expiresAt - window.startedAt <= E2EE_LIVE_LOCATION_MAX_WINDOW_MS;

/**
 * Un signal du partage part PENDANT sa fenêtre (même horloge, à la tolérance près) : sans ce lien, chaque signal portant
 * sa fenêtre, un expéditeur la ferait glisser et les 480 minutes ne borneraient rien. Le registre du destinataire fige
 * en plus la fenêtre d'un partage à sa première vue et confronte `sentAt` à sa propre horloge (#24660, lot 3).
 */
const sentWithinWindow = (window: Window): boolean =>
  window.sentAt >= window.startedAt - E2EE_LIVE_LOCATION_CLOCK_TOLERANCE_MS &&
  window.sentAt <= window.expiresAt + E2EE_LIVE_LOCATION_CLOCK_TOLERANCE_MS;

export const e2eeLiveLocationPointSchema = header
  .extend({
    kind: z.literal('live-location-point'),
    shareId: e2eeLiveLocationShareIdSchema,
    /** Croissant dans un partage : un point plus ancien que le dernier vu ne s'affiche pas. */
    seq: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    startedAt: epochMs,
    expiresAt: epochMs,
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracy: z.number().min(0).optional(),
    altitude: z.number().optional(),
    speed: z.number().min(0).optional(),
    heading: z.number().min(0).lt(360).optional(),
    device: deviceSchema.optional(),
  })
  .refine(windowHolds, { message: 'live location window outside (0, 480 min]' })
  .refine(sentWithinWindow, { message: 'live location point sent outside its window' });

export const e2eeLiveLocationStopSchema = header.extend({
  kind: z.literal('live-location-stop'),
  shareId: e2eeLiveLocationShareIdSchema,
});

/**
 * L'identifiant d'une distribution Sender Key : un UUID version 4 ALÉATOIRE, tiré à chaque époque, sous sa forme
 * CANONIQUE minuscule (celle que rend `distributionId()` de libsignal). `UUID().uuidString` en Swift est en majuscules :
 * deux écritures du même identifiant ne lieraient pas la même distribution.
 */
export const E2EE_LIVE_LOCATION_DISTRIBUTION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * La taille décodée d'un `SenderKeyDistributionMessage` libsignal. Le minimum est STRUCTUREL : l'octet de version, puis
 * en protobuf l'identifiant de distribution (18), la chaîne et l'itération (2 au moins chacune), la clé de chaîne (34)
 * et la clé de signature (35), soit 92 ; aucun corps plus court n'est une distribution complète. Mesuré sur la libsignal
 * de la passerelle (0.106.2) : 94 à 96 octets pour 2 000 distributions neuves, 96 à 97 jusqu'à l'itération 3 700 ; le
 * maximum structurel est 100 (deux entiers sur cinq octets). La borne haute laisse 60 octets à une évolution de
 * l'en-tête : un lecteur qui refuserait une distribution d'une version ultérieure perdrait tous les points de l'époque.
 */
export const E2EE_LIVE_LOCATION_KEY_DISTRIBUTION_BYTES = { min: 92, max: 160 } as const;

/** La plus longue distribution en caractères base64, bornée AVANT tout examen de sa forme. */
const DISTRIBUTION_BASE64_MAX = Math.ceil(E2EE_LIVE_LOCATION_KEY_DISTRIBUTION_BYTES.max / 3) * 4;

/** La plus grande époque : un `UInt32`, le même entier sur les trois clients. */
export const E2EE_LIVE_LOCATION_EPOCH_MAX = 0xffffffff;

/**
 * LA CLÉ D'UNE ÉPOQUE (#24660, lot 3a) : le `SenderKeyDistributionMessage` qui permet de lire les points de cette
 * époque, adressé par la session par paire à CHAQUE appareil destinataire, et rangé (une enveloppe par appareil, sans
 * réveil). Jamais dans la carte, jamais sur le canal des points.
 *
 * - `shareId` : le partage que la clé sert. Le destinataire lie `(conversationId, authorUserId, authorDeviceId,
 *   distributionId) → (shareId, epoch)`, l'auteur étant celui de l'ENVELOPPE PAR PAIRE (authentifié par le ratchet).
 *   La clé de ce lien COMMENCE par l'auteur : n'importe quel membre peut forger une distribution sous le
 *   `distributionId` d'un autre (libsignal ne le lie pas à son créateur), donc un lien indexé par `distributionId` seul
 *   laisserait un membre écraser celui d'un autre. De même, le registre des partages, l'arrêt et les points
 *   s'indexent par `(auteur, shareId)`, jamais par `shareId` seul — tous les membres connaissent celui d'un autre par
 *   sa carte. Un point n'est admis que si son clair porte la conversation, l'auteur et le `shareId` du lien par lequel
 *   il a été déchiffré ; l'époque, elle, ne voyage pas dans le point : elle EST la distribution.
 * - `distributionId` : la distribution libsignal. Elle est DÉJÀ dans `distribution` ; elle est répétée en clair pour que
 *   le destinataire la confronte, après `SenderKeyDistributionMessage.deserialize`, à `distributionId()` — une clé dont
 *   les deux diffèrent est refusée, sans quoi le signal lierait un partage à une autre distribution que celle qu'il
 *   remet.
 * - `epoch` : l'ordre des distributions d'un partage, strictement croissant. Une rotation a lieu à 60 minutes ou
 *   3 600 itérations, ET à tout changement de membres ou d'appareils (audit du lot 2) ; une clé d'époque inférieure ou
 *   égale à la dernière liée, sous un autre `distributionId`, est un rejeu ou un retour en arrière : refusée.
 * - `distribution` : le message libsignal, en base64 STANDARD et CANONIQUE, de 92 à 160 octets décodés, octet de tête
 *   0x33. Seule la forme est jugée ici ; la validité est à libsignal (`processSenderKeyDistributionMessage`).
 * - `startedAt` / `expiresAt` : la fenêtre du partage, aux mêmes bornes que le point et liée de même à `sentAt`. Une clé
 *   n'est gardée que jusqu'à `expiresAt` + 2 minutes, ou jusqu'à l'arrêt.
 *
 * Aucun champ facultatif : une clé à laquelle il manque un champ, ou dont un champ sort du contrat, est refusée ENTIÈRE.
 */
export const e2eeLiveLocationKeySchema = header
  .extend({
    kind: z.literal('live-location-key'),
    shareId: e2eeLiveLocationShareIdSchema,
    distributionId: z.string().regex(E2EE_LIVE_LOCATION_DISTRIBUTION_ID_PATTERN),
    epoch: z.number().int().min(0).max(E2EE_LIVE_LOCATION_EPOCH_MAX),
    distribution: z
      .string()
      .max(DISTRIBUTION_BASE64_MAX)
      .refine(isCanonicalBase64, 'base64 standard canonique attendu')
      .refine((body) => isSenderKeyWireBase64(body, E2EE_LIVE_LOCATION_KEY_DISTRIBUTION_BYTES), 'SenderKeyDistributionMessage attendu'),
    startedAt: epochMs,
    expiresAt: epochMs,
  })
  .refine(windowHolds, { message: 'live location window outside (0, 480 min]' })
  .refine(sentWithinWindow, { message: 'live location key sent outside its window' });

export type E2EELiveLocationPoint = Readonly<z.infer<typeof e2eeLiveLocationPointSchema>>;
export type E2EELiveLocationStop = Readonly<z.infer<typeof e2eeLiveLocationStopSchema>>;
export type E2EELiveLocationKey = Readonly<z.infer<typeof e2eeLiveLocationKeySchema>>;
export type E2EELiveLocationSignal = E2EELiveLocationPoint | E2EELiveLocationStop | E2EELiveLocationKey;

const isLiveLocationKind = (kind: string): kind is E2EELiveLocationKind =>
  (E2EE_LIVE_LOCATION_KINDS as readonly string[]).includes(kind);

const SCHEMAS = {
  'live-location-point': e2eeLiveLocationPointSchema,
  'live-location-stop': e2eeLiveLocationStopSchema,
  'live-location-key': e2eeLiveLocationKeySchema,
} as const;

const schemaOf = (kind: E2EELiveLocationKind) => SCHEMAS[kind];

export type E2EELiveLocationOpening =
  | { readonly verdict: 'admitted'; readonly signal: E2EELiveLocationSignal }
  /** Un point, un arrêt ou une clé hors contrat : réglé, jamais affiché ni lié. */
  | { readonly verdict: 'invalid-fields' }
  /** Tout le reste — un message, un autre signal, un clair mal placé ou illisible : l'ouverture ordinaire en décide. */
  | { readonly verdict: 'other'; readonly opening: E2EEOpening };

/** Une clé à `null` se lit absente, à chaque niveau (`decodeIfPresent`). */
const withoutNulls = (value: unknown): unknown => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== null)
      .map(([key, entry]) => [key, withoutNulls(entry)]),
  );
};

/**
 * L'état du téléphone se lit champ par champ, comme en clair (#23812) : un champ hors contrat (un réseau d'une version
 * ultérieure, une batterie au pourcent) est retiré SEUL, il ne refuse jamais la position qui l'accompagne. Sans aucun
 * champ lisible, `device` est absent.
 */
const tolerantDevice = (value: unknown): Record<string, unknown> | undefined => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const fields = value as Record<string, unknown>;
  const kept = Object.fromEntries(
    Object.entries(deviceSchema.shape).flatMap(([key, schema]) => {
      const field = schema.safeParse(fields[key]);
      return field.success && field.data !== undefined ? [[key, field.data]] : [];
    }),
  );
  return Object.keys(kept).length > 0 ? kept : undefined;
};

const recordOf = (plaintext: E2EEPlaintext): unknown => {
  const text = typeof plaintext === 'string' ? plaintext : new TextDecoder('utf-8', { fatal: true }).decode(plaintext);
  const record = withoutNulls(JSON.parse(text));
  if (record === null || typeof record !== 'object' || Array.isArray(record)) return record;
  const { device, ...rest } = record as Record<string, unknown>;
  const kept = tolerantDevice(device);
  return kept === undefined ? rest : { ...rest, device: kept };
};

/**
 * Ouvre un clair qui PEUT être un signal de position en direct. L'ouverture
 * ordinaire juge d'abord la version, la conversation et l'auteur ; seul un
 * signal admis d'un genre de ce module est relu contre son schéma, et le clair
 * est alors déjà de l'UTF-8 et du JSON valides.
 */
export function openE2EELiveLocationSignal(plaintext: E2EEPlaintext, origin: E2EEEnvelopeOrigin): E2EELiveLocationOpening {
  const opening = openE2EEPlaintext(plaintext, origin);
  if (opening.payload !== 'signal' || opening.verdict !== 'admitted-unknown-kind' || !isLiveLocationKind(opening.header.kind)) {
    return { verdict: 'other', opening };
  }
  const signal = schemaOf(opening.header.kind).safeParse(recordOf(plaintext));
  return signal.success ? { verdict: 'admitted', signal: signal.data } : { verdict: 'invalid-fields' };
}

export type E2EEPairwiseLiveLocationOpening =
  | { readonly verdict: 'admitted'; readonly signal: E2EELiveLocationStop | E2EELiveLocationKey }
  /**
   * Un point arrivé par une enveloppe par paire. Il ne voyage que par la Sender Key, sur le canal des points (lot 2) :
   * par paire, la passerelle le rangerait, hors du palier unique, et chaque point avancerait la ratchet de chaque
   * session. Réglé, jamais affiché.
   */
  | { readonly verdict: 'refused'; readonly reason: 'wrong-channel' }
  | { readonly verdict: 'invalid-fields' }
  | { readonly verdict: 'other'; readonly opening: E2EEOpening };

/**
 * Ouvre le clair d'une ENVELOPPE PAR PAIRE qui peut être un signal de position en direct : l'arrêt et la clé d'époque y
 * sont admis, un point y est refusé (`wrong-channel`). C'est l'entrée des clients pour le canal par paire ;
 * `openSealedE2EELiveLocationPoint` est celle du canal des points, et `openE2EELiveLocationSignal` ne juge que le
 * contrat, sans canal.
 */
export function openPairwiseE2EELiveLocationSignal(plaintext: E2EEPlaintext, origin: E2EEEnvelopeOrigin): E2EEPairwiseLiveLocationOpening {
  const opening = openE2EELiveLocationSignal(plaintext, origin);
  if (opening.verdict !== 'admitted') return opening;
  return opening.signal.kind === 'live-location-point'
    ? { verdict: 'refused', reason: 'wrong-channel' }
    : { verdict: 'admitted', signal: opening.signal };
}

/** Le JSON canonique d'un signal de position en direct. Lève sur un signal hors contrat ; une clé inconnue n'est jamais écrite. */
export function encodeE2EELiveLocationSignal(signal: E2EELiveLocationSignal): string {
  return e2eeCanonicalJson(schemaOf(signal.kind).parse(signal));
}

/** Les décimales d'une latitude ou d'une longitude publiées : 1e-7 degré, soit 1,1 cm à l'équateur. */
export const E2EE_LIVE_LOCATION_COORDINATE_DECIMALS = 7;

/** Les décimales d'une précision, d'une altitude, d'une vitesse et d'un cap publiés : le décimètre, le dixième de degré. */
export const E2EE_LIVE_LOCATION_MEASURE_DECIMALS = 1;

/**
 * La magnitude à partir de laquelle une mesure facultative n'est pas physique : une précision d'un million de
 * kilomètres, une altitude au-delà de l'orbite lunaire, une vitesse plus de trois fois celle de la lumière. Elle tombe
 * SEULE, la position reste : sans cette borne, la plus longue écriture d'un double (`-1.7976931348623157e+308`)
 * reviendrait par la quantification et romprait le palier.
 */
export const E2EE_LIVE_LOCATION_MEASURE_MAGNITUDE_MAX = 1e9;

/** Arrondi au plus proche, les égalités LOIN de zéro (`.rounded()` de Swift) ; -0 s'écrit 0. */
const roundAway = (value: number, decimals: number): number => {
  const factor = 10 ** decimals;
  return (Math.sign(value) * Math.round(Math.abs(value) * factor)) / factor + 0;
};

/** Une mesure non finie, ou hors de toute magnitude physique, tombe SEULE ; la position reste. */
const measure = (value: number | undefined): number | undefined =>
  value === undefined || !Number.isFinite(value) || Math.abs(value) >= E2EE_LIVE_LOCATION_MEASURE_MAGNITUDE_MAX
    ? undefined
    : roundAway(value, E2EE_LIVE_LOCATION_MEASURE_DECIMALS);

/**
 * Une mesure qui ne peut pas être négative (précision, vitesse) : une valeur négative est la sentinelle « invalide » des
 * plateformes (`-1` de `CLLocation.speed`, `.course`, `.horizontalAccuracy`), elle tombe seule.
 */
const magnitude = (value: number | undefined): number | undefined => (value !== undefined && value < 0 ? undefined : measure(value));

/** Un cap négatif tombe (sentinelle) ; au-delà d'un tour, il se ramène dans [0, 360) avant et après l'arrondi. */
const turn = (heading: number | undefined): number | undefined => {
  const rounded = magnitude(heading === undefined || !Number.isFinite(heading) ? heading : heading % 360);
  return rounded === undefined || rounded < 360 ? rounded : 0;
};

const present = (record: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined));

/**
 * LA QUANTIFICATION D'UN POINT, par l'émetteur, AVANT le remplissage (#24660, lot 3a). Le palier de 512 octets ne tient
 * pas à la précision d'un double : un point réaliste (coordonnées, précision, altitude, vitesse et cap à dix-sept
 * chiffres significatifs) fait 524 octets en JSON canonique. Quantifié, le plus long point possible en fait 486
 * (vecteur `point-longest`) — avec des identifiants d'en-tête de 24 caractères (ObjectId), ce que la passerelle impose
 * à l'origine ; des identifiants plus longs peuvent encore dépasser le palier (vecteur
 * `point-identifiers-too-long-is-skipped`).
 *
 * Une mesure que les plateformes rendent comme sentinelle (`-1` pour une vitesse, un cap ou une précision invalides ;
 * NaN ; ±Infinity) tombe SEULE, comme une mesure hors de toute magnitude physique : la position reste, le partage aussi.
 * Lève seulement si la POSITION elle-même, la fenêtre ou l'en-tête sortent du contrat.
 *
 * La règle est celle de l'ÉMETTEUR seul : un destinataire lit le JSON, il ne le réécrit pas, et ne vérifie aucune
 * précision. Une quantification divergente entre deux clients ne casse donc aucune lecture ; les vecteurs n'en
 * fixent pas moins le résultat, pour que les trois émetteurs remplissent pareil.
 */
export function quantizeE2EELiveLocationPoint(point: E2EELiveLocationPoint): E2EELiveLocationPoint {
  return e2eeLiveLocationPointSchema.parse(
    present({
      ...point,
      latitude: roundAway(point.latitude, E2EE_LIVE_LOCATION_COORDINATE_DECIMALS),
      longitude: roundAway(point.longitude, E2EE_LIVE_LOCATION_COORDINATE_DECIMALS),
      accuracy: magnitude(point.accuracy),
      altitude: measure(point.altitude),
      speed: magnitude(point.speed),
      heading: turn(point.heading),
    }),
  );
}

const SPACE = 0x20;

/**
 * Le clair d'un point tel que la Sender Key le scelle : EXACTEMENT `E2EE_LIVE_LOCATION_POINT_PADDED_BYTES` octets, le JSON
 * canonique en UTF-8 suivi d'espaces (comme `padE2EEPlaintext`). Un palier UNIQUE, quel que soit le nombre de
 * destinataires : la taille du chiffré ne dit ni quels champs facultatifs le point porte, ni où il est (une longitude à
 * trois chiffres de partie entière s'écrit plus long qu'une à un chiffre).
 *
 * LÈVE (`RangeError`) si le JSON canonique dépasse le palier, et sur tout signal hors contrat ou d'un autre genre :
 * jamais un point tronqué, jamais un point plus long que les autres. Quantifier d'abord
 * (`quantizeE2EELiveLocationPoint`). Le destinataire relit le résultat par `openSealedE2EELiveLocationPoint` (ou
 * `openE2EELiveLocationSignal`) : JSON ne voit dans les espaces finaux que des blancs, aucun dépouillement n'est requis.
 */
export function padE2EELiveLocationPoint(point: E2EELiveLocationPoint): Uint8Array {
  const bytes = new TextEncoder().encode(e2eeCanonicalJson(e2eeLiveLocationPointSchema.parse(point)));
  if (bytes.length > E2EE_LIVE_LOCATION_POINT_PADDED_BYTES) {
    throw new RangeError(`e2ee live location: point of ${bytes.length} bytes over the ${E2EE_LIVE_LOCATION_POINT_PADDED_BYTES}-byte tier`);
  }
  const padded = new Uint8Array(E2EE_LIVE_LOCATION_POINT_PADDED_BYTES).fill(SPACE);
  padded.set(bytes);
  return padded;
}

/**
 * L'ENTRÉE UNIQUE DE L'ÉMETTEUR (#24660, audit du lot 3a) : quantifie puis remplit le point, et rend le clair à sceller
 * par la Sender Key — ou `null` quand ce point ne peut pas partir (position hors contrat, palier dépassé malgré la
 * quantification). Sur `null`, l'émetteur SAUTE ce point et garde son partage : un point manqué se rattrape au suivant,
 * un partage arrêté ne se rattrape pas.
 */
export function prepareE2EELiveLocationPoint(point: E2EELiveLocationPoint): Uint8Array | null {
  try {
    return padE2EELiveLocationPoint(quantizeE2EELiveLocationPoint(point));
  } catch {
    return null;
  }
}

export type E2EESealedLiveLocationPointOpening =
  | { readonly verdict: 'admitted'; readonly point: E2EELiveLocationPoint }
  /** Un clair qui n'a pas exactement la taille du palier : l'émetteur ne l'a pas rempli. */
  | { readonly verdict: 'refused'; readonly reason: 'not-padded' }
  /** Un arrêt ou une clé arrivés par la Sender Key : ces genres voyagent par paire, jamais sur le canal des points. */
  | { readonly verdict: 'refused'; readonly reason: 'not-a-point' }
  | { readonly verdict: 'refused'; readonly reason: 'invalid-fields' }
  /** Ce que l'ouverture ordinaire juge : un message, un clair illisible, une version future, un point mal placé. */
  | { readonly verdict: 'refused'; readonly reason: 'other'; readonly opening: E2EEOpening };

/**
 * Ouvre le clair que `groupDecrypt` a rendu pour un corps du canal des points. Seul un POINT, rempli au palier exact,
 * est admis. `origin` porte la conversation de l'événement et l'auteur LIÉ à la distribution par sa clé d'époque (reçue
 * par paire), jamais l'émetteur que la passerelle déclare.
 */
export function openSealedE2EELiveLocationPoint(plaintext: Uint8Array, origin: E2EEEnvelopeOrigin): E2EESealedLiveLocationPointOpening {
  if (plaintext.length !== E2EE_LIVE_LOCATION_POINT_PADDED_BYTES) return { verdict: 'refused', reason: 'not-padded' };
  const opening = openE2EELiveLocationSignal(plaintext, origin);
  switch (opening.verdict) {
    case 'admitted':
      return opening.signal.kind === 'live-location-point'
        ? { verdict: 'admitted', point: opening.signal }
        : { verdict: 'refused', reason: 'not-a-point' };
    case 'invalid-fields':
      return { verdict: 'refused', reason: 'invalid-fields' };
    default:
      return { verdict: 'refused', reason: 'other', opening: opening.opening };
  }
}
