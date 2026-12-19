/**
 * LA POSITION EN DIRECT CHIFFRÉE (#24660, lot 1) — les deux SIGNAUX d'un partage
 * dans une conversation `e2ee` : `live-location-point` et `live-location-stop`.
 *
 * Chaque point part comme un signal du protocole, une enveloppe par appareil
 * (Sesame), comme WhatsApp et Signal : la passerelle ne relaie qu'un chiffré
 * opaque et ne range aucune coordonnée. Un point SE DÉCRIT LUI-MÊME
 * (`shareId`, `startedAt`, `expiresAt`) : un appareil ajouté en cours de partage
 * l'affiche sans la carte.
 *
 * Ces deux actions restent HORS de `e2eeSignalV1Schema` tant que les trois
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
import { MESSAGE_LIVE_LOCATION_MAX_MINUTES } from './message-live-location.js';
import { LIVE_DEVICE_NETWORKS } from './socketio-events/location.js';

export const E2EE_LIVE_LOCATION_KINDS = ['live-location-point', 'live-location-stop'] as const;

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
  .refine((point) => point.expiresAt > point.startedAt && point.expiresAt - point.startedAt <= E2EE_LIVE_LOCATION_MAX_WINDOW_MS, {
    message: 'live location window outside (0, 480 min]',
  })
  /**
   * Un point part PENDANT sa fenêtre (même horloge, à la tolérance près) : sans ce lien, chaque point portant sa
   * fenêtre, un expéditeur la ferait glisser et les 480 minutes ne borneraient rien. Le registre du destinataire
   * fige en plus la fenêtre d'un partage à sa première vue et confronte `sentAt` à sa propre horloge (#24660, lot 3).
   */
  .refine(
    (point) =>
      point.sentAt >= point.startedAt - E2EE_LIVE_LOCATION_CLOCK_TOLERANCE_MS &&
      point.sentAt <= point.expiresAt + E2EE_LIVE_LOCATION_CLOCK_TOLERANCE_MS,
    { message: 'live location point sent outside its window' },
  );

export const e2eeLiveLocationStopSchema = header.extend({
  kind: z.literal('live-location-stop'),
  shareId: e2eeLiveLocationShareIdSchema,
});

export type E2EELiveLocationPoint = Readonly<z.infer<typeof e2eeLiveLocationPointSchema>>;
export type E2EELiveLocationStop = Readonly<z.infer<typeof e2eeLiveLocationStopSchema>>;
export type E2EELiveLocationSignal = E2EELiveLocationPoint | E2EELiveLocationStop;

const isLiveLocationKind = (kind: string): kind is E2EELiveLocationKind =>
  (E2EE_LIVE_LOCATION_KINDS as readonly string[]).includes(kind);

const schemaOf = (kind: E2EELiveLocationKind) =>
  kind === 'live-location-point' ? e2eeLiveLocationPointSchema : e2eeLiveLocationStopSchema;

export type E2EELiveLocationOpening =
  | { readonly verdict: 'admitted'; readonly signal: E2EELiveLocationSignal }
  /** Un point ou un arrêt hors contrat : réglé, jamais affiché. */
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

/** Le JSON canonique d'un signal de position en direct. Lève sur un signal hors contrat ; une clé inconnue n'est jamais écrite. */
export function encodeE2EELiveLocationSignal(signal: E2EELiveLocationSignal): string {
  return e2eeCanonicalJson(schemaOf(signal.kind).parse(signal));
}
