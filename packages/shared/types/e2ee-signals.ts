/**
 * LE RELAIS DES SIGNAUX CHIFFRÉS D'UNE CONVERSATION E2EE (#13142, #13060).
 *
 * Dans une conversation `e2ee`, tout ce qui se passe entre deux clients — une
 * réaction, la frappe, un accusé de réception ou de lecture, la progression de
 * lecture d'un média, une modification, une suppression pour tous, une vue
 * unique consommée, un épinglage — voyage comme un MESSAGE DE CONTRÔLE libsignal
 * (Signal, « Sealed sender » mis à part : `SyncMessage`, `ReactionMessage`,
 * `DeleteForEveryone`, `TypingMessage`, `ReceiptMessage` sont des contenus
 * chiffrés de bout en bout, jamais des appels d'API lisibles).
 *
 * La passerelle ne voit qu'une enveloppe OPAQUE par appareil destinataire :
 * UNE route (`POST /e2ee/conversations/:conversationId/signals`) et UN événement
 * socket (`e2ee:send-signal`), quel que soit le signal. Le type du signal, sa
 * cible et sa valeur sont DANS le chiffré. Les enveloppes repartent par le même
 * chemin que celles des messages (`e2ee:envelope`, `GET /e2ee/envelopes`).
 *
 * Ce que la passerelle voit encore (et que la décision du 2026-10-26 documente) :
 * qui écrit à qui, quand, combien d'enveloppes, leur taille (remplie par paliers
 * côté client), et l'indicateur `wake` que l'expéditeur pose pour demander un
 * réveil. Elle distingue aussi un MESSAGE (qui crée une ligne `Message` indexée
 * par `POST /conversations/:id/messages`) d'un SIGNAL (qui n'en crée aucune).
 */
import { z } from 'zod';
import { E2EE_SEND_SHAPE, LIBSIGNAL_PROTOCOL, e2eeDeviceIdSchema, type E2EEDevicesMismatch } from './e2ee-directory.js';

/** La route unique des signaux, sous `/api/v1`. */
export const E2EE_SIGNAL_ROUTE = '/e2ee/conversations/:conversationId/signals' as const;

/**
 * Les paliers de remplissage du clair d'une enveloppe (octets), communs aux
 * messages et aux signaux : une réaction ne se distingue pas d'un message court.
 * Au-delà du dernier palier, le clair se remplit au multiple suivant de
 * `E2EE_PADDING_STEP` : sa taille exacte ne se lit jamais. Chaque palier est
 * borné par le budget des enveloppes (`E2EE_ENVELOPE_BOUNDS` : 64 Kio par
 * enveloppe, 512 Kio au total, divisé par le nombre d'enveloppes), moins la
 * marge de chiffrement `E2EE_PADDING_CIPHER_OVERHEAD`. Miroir : `E2EEPadding`
 * (MeeshyE2EE).
 */
export const E2EE_PADDING_TIERS = [256, 1024, 4096, 16384] as const;
export const E2EE_PADDING_STEP = 16384;
/**
 * Ce que libsignal ajoute au clair, majoré : un premier message (PreKey, PQXDH
 * avec Kyber1024) ajoute 1 753 à 1 761 octets, un message ordinaire 98 à 106
 * (mesuré, libsignal 0.106.2, clairs de 0 à 4 096 octets).
 */
export const E2EE_PADDING_CIPHER_OVERHEAD = 2048;

const PADDING_ENVELOPE_BYTES = 64 * 1024;
const PADDING_TOTAL_BYTES = 512 * 1024;

/** Le plus grand clair que `recipients` enveloppes portent sous les deux plafonds. */
export const e2eePaddingCeiling = (recipients: number): number =>
  Math.min(PADDING_ENVELOPE_BYTES, Math.floor(PADDING_TOTAL_BYTES / Math.max(recipients, 1))) - E2EE_PADDING_CIPHER_OVERHEAD;

/** La taille d'un clair une fois rempli pour `recipients` enveloppes. Miroir : `E2EEPadding.paddedLength`. */
export const e2eePaddedLength = (length: number, recipients: number): number => {
  const ceiling = e2eePaddingCeiling(recipients);
  if (length > ceiling) return length;
  const bucket = E2EE_PADDING_TIERS.find((tier) => tier >= length) ?? Math.ceil(length / E2EE_PADDING_STEP) * E2EE_PADDING_STEP;
  return Math.min(bucket, ceiling);
};

/**
 * Comment la passerelle remet un signal (#24660).
 *
 * - `stored` (défaut, et seul mode d'une passerelle ou d'un client antérieurs) :
 *   une enveloppe RANGÉE par appareil, servie hors ligne, effacée à l'accusé.
 * - `transient` : remise en temps réel SANS être rangée — aucun `createMany`, rien
 *   à relire par `GET /e2ee/envelopes`. C'est le mode des points d'une position en
 *   direct : persistés, ils feraient une trajectoire chiffrée de milliers
 *   d'enveloppes gardées trente jours chez un appareil éteint. Un pair qui ouvre
 *   plus tard reçoit le point suivant.
 */
export const E2EE_SIGNAL_DELIVERIES = ['stored', 'transient'] as const;

export type E2EESignalDelivery = (typeof E2EE_SIGNAL_DELIVERIES)[number];

/**
 * Le plus long corps d'une enveloppe transitoire, en caractères base64 : un clair
 * rempli au palier de 1 024 octets plus un message PreKey (≈ 1 761 octets) tient
 * dessous. Un point de position fait moins de 450 octets canoniques.
 */
export const E2EE_TRANSIENT_SIGNAL_BODY_MAX = 4096;

/**
 * La capacité d'un appareil qui SAIT lire une position en direct chiffrée
 * (#24660) : seul un tel appareil reçoit les enveloppes transitoires. Un client
 * antérieur ne la déclare pas — il rangerait chaque point en signal inconnu et le
 * garderait 37 jours sans jamais l'afficher —, et la passerelle les lui retient
 * comme à un appareil hors ligne.
 */
export const E2EE_LIVE_LOCATION_CAPABILITY = 'live-location-v1' as const;

/**
 * Un envoi de signal : les enveloppes libsignal, l'appareil émetteur, ceux de
 * mes appareils que je n'ai pas approuvés (Sesame), l'indicateur de réveil et le
 * mode de remise.
 */
export const e2eeSignalRelayRequestSchema = z.object({
  protocol: z.literal(LIBSIGNAL_PROTOCOL),
  senderDeviceId: e2eeDeviceIdSchema,
  envelopes: E2EE_SEND_SHAPE.envelopes.unwrap(),
  unapprovedOwnDevices: E2EE_SEND_SHAPE.unapprovedOwnDevices.default([]),
  /** L'expéditeur demande un réveil des appareils destinataires ; jamais le type du signal. */
  wake: z.boolean().default(false),
  /** Absent : `stored`, comme avant #24660. */
  delivery: z.enum(E2EE_SIGNAL_DELIVERIES).default('stored'),
});

/**
 * Pourquoi un envoi TRANSITOIRE est refusé, ou `null`. Un signal qui ne se range
 * pas ne réveille personne (un push pour un point déjà périmé à son arrivée), et
 * son corps tient sous `E2EE_TRANSIENT_SIGNAL_BODY_MAX`. Hors du schéma, pour que
 * la charge socket puisse encore l'étendre.
 */
export const transientSignalRefusal = (request: Pick<E2EESignalRelayRequest, 'delivery' | 'wake' | 'envelopes'>): 'wake' | 'body' | null => {
  if (request.delivery !== 'transient') return null;
  if (request.wake) return 'wake';
  return request.envelopes.some((envelope) => envelope.body.length > E2EE_TRANSIENT_SIGNAL_BODY_MAX) ? 'body' : null;
};

export type E2EESignalRelayRequest = z.infer<typeof e2eeSignalRelayRequestSchema>;

/** L'événement socket unique : la même charge, plus la conversation. */
export const e2eeSignalSocketPayloadSchema = e2eeSignalRelayRequestSchema.extend({
  conversationId: z.string().regex(/^[a-f0-9]{24}$/, 'identifiant attendu'),
});

export type E2EESignalSocketPayload = z.infer<typeof e2eeSignalSocketPayloadSchema>;

/**
 * Ce que la route et l'accusé socket rendent : l'identifiant opaque du signal,
 * le nombre d'enveloppes ADRESSÉES (jamais celui des remises : il dirait quels
 * appareils déclarent quoi), et le mode de remise APPLIQUÉ. Une passerelle
 * antérieure à #24660 ne renvoie pas `delivery` : elle a rangé un envoi demandé
 * `transient`, et le client arrête alors le partage.
 */
export type E2EESignalRelayResponse = {
  readonly signalId: string;
  readonly envelopes: number;
  readonly delivery?: E2EESignalDelivery;
};

/**
 * L'accusé de l'événement socket : comme celui de `message:send`, un refus Sesame
 * porte à plat l'écart à résoudre (`missing`, `extra`, `stale`).
 */
export type E2EESignalAck = {
  readonly success: boolean;
  readonly data?: E2EESignalRelayResponse;
  readonly error?: string;
  readonly code?: string;
} & Partial<E2EEDevicesMismatch>;
