/**
 * LES CONSTANTES DU TALKIE (#13935) — bornes, encodages, codes de refus et raisons
 * de fin. Elles vivent HORS de `./talkie.ts` pour qu'un client léger (le web,
 * #16638) les lise sans embarquer Zod : `./talkie.ts` les répand, rien ne change
 * pour ses lecteurs.
 */

/**
 * Une prise de parole dure au plus 15 s, comme la copie vocale qui la double (#20579, 30 s auparavant).
 * Servie dans l'accusé (`maxDurationMs`) : l'émetteur web, iOS et Android programme l'échéance de sa voix en direct sur
 * `min(servi, sa constante)`, donc un client publié avant #20579 (constante de 30 s) s'arrête lui aussi à 15 s ; et la
 * passerelle coupe à cette durée plus la marge du dernier fragment, quel que soit le client. Ce que l'accusé ne borne
 * pas : la COPIE VOCALE d'un repli, qui n'a pas d'accusé ouvert — un Android publié avant #20579 l'enregistre jusqu'à
 * sa constante locale de 30 s. Côté réception, les clients bornent une voix annoncée à 30 s (`incomingCeiling` iOS,
 * `INCOMING_CEILING_MS` Android) : une passerelle encore à 30 s n'y est pas coupée à 15 s.
 */
export const TALKIE_MAX_DURATION_MS = 15_000;
/**
 * Plafond d'une voix REÇUE (#21156), le même sur web, iOS (`incomingCeiling`) et Android (`INCOMING_CEILING_MS`) :
 * une passerelle publiée avant #20579 sert encore 30 s, et une durée absurde ne garde jamais une prise de parole ouverte.
 */
export const TALKIE_INCOMING_CEILING_MS = 30_000;
/** Un fragment de ~500 ms en AAC mono 64 kb/s pèse ~4 Ko : 16 Ko laissent de la marge sans ouvrir un tuyau. */
export const TALKIE_MAX_CHUNK_BYTES = 16_384;
/** Plafond d'une prise de parole entière : gardé à la mesure de 30 s à 64 kb/s (≈ 240 Ko, doublés), large pour 15 s. */
export const TALKIE_MAX_TOTAL_BYTES = 512_000;
/** Plafond du NOMBRE de fragments d'une prise de parole : gardé à 30 s par fragments de 100 ms, large pour 15 s. */
export const TALKIE_MAX_CHUNKS = 300;
/**
 * Une voix SCELLÉE (#13949) ne porte, à l'ouverture, que l'IDENTIFIANT de la clé de sa prise de parole
 * (base64url, au moins 16 octets aléatoires). La clé elle-même voyage par le relais des signaux E2EE
 * (`e2ee-signals.ts`) : une enveloppe libsignal par appareil, Sesame compris. Le serveur ne lit ni l'un ni l'autre.
 */
export const TALKIE_SEAL_KEY_ID_CHARS = { min: 22, max: 64 } as const;
/** Le seul encodage relayé au MVP : celui du vocal (AAC mono, trames ADTS lisibles dès la première). */
export const TALKIE_CODECS = ['aac-adts'] as const;
export type TalkieCodec = (typeof TALKIE_CODECS)[number];
/**
 * L'encodage d'une voix SCELLÉE (#13949) : de l'AAC ADTS chiffré fragment par fragment sur l'appareil. Il vit HORS de
 * {@link TALKIE_CODECS} À DESSEIN : les clients déployés n'ouvrent qu'un encodage de cette liste (web
 * `decodeTalkieIncoming`, iOS et Android `isPlayable`), donc aucun ne joue comme du son une charge qu'il ne déchiffre pas.
 */
export const TALKIE_SEALED_CODEC = 'sealed-aac-adts' as const;
export type TalkieSealedCodec = typeof TALKIE_SEALED_CODEC;
/** Ce que `talkie:start` et `talkie:incoming` peuvent porter : la voix en clair, ou la voix scellée. */
export type TalkieWireCodec = TalkieCodec | TalkieSealedCodec;

/**
 * `live` : le destinataire a une socket, la voix sort chez lui en direct.
 * `waking` (#17142) : il n'en a pas mais il est joignable par push — un réveil part, la voix est gardée en mémoire et
 * rejouée dans l'ordre quand il émet `talkie:join`, puis le direct continue.
 */
export const TALKIE_DELIVERIES = ['live', 'waking'] as const;
export type TalkieDelivery = (typeof TALKIE_DELIVERIES)[number];

/** Après la fin d'une prise de parole réveillée, le destinataire a encore 60 s pour la rejoindre et l'entendre. */
export const TALKIE_JOIN_WINDOW_MS = 60_000;

/** Le type (`data.type`) du push de réveil, sur les deux canaux (PushToTalk et notification haute priorité). */
export const TALKIE_PUSH_TYPES = { INCOMING: 'talkie_incoming' } as const;

/**
 * Le repli n'est pas une erreur (précision du porteur, #17141) : l'émetteur lit une INFORMATION. La copie vocale est
 * créée par le CLIENT émetteur, dans la conversation la plus récente avec ce destinataire (`conversationId` de l'accusé).
 */
export const TALKIE_FALLBACK_VOICE_MESSAGE =
  'L’utilisateur n’est pas disponible pour un accès d’urgence. Un message sera créé et envoyé dans votre conversation la plus récente avec lui.';

export const TALKIE_ERROR_CODES = {
  /** Pas de lien d'au moins Proche, blocage, compte inconnu ou désactivé — indistincts. */
  NOT_ALLOWED: 'TALKIE_NOT_ALLOWED',
  /** Le destinataire a coupé la réception directe (pour moi ou pour tous). */
  BLOCKED: 'TALKIE_BLOCKED',
  /** La conversation directe de la paire est chiffrée de bout en bout : aucun clair ne passe (E10). */
  E2EE_CONVERSATION: 'TALKIE_E2EE_CONVERSATION',
  /**
   * Envoyer un message vocal à la place : le destinataire est en appel, en Ne pas déranger, sans
   * appareil connecté — ou sa présence n'est pas servie à l'émetteur (masquée), auquel cas c'est le
   * même code quel que soit son état. Le client affiche un libellé NEUTRE, sans en dire la raison.
   */
  FALLBACK_VOICE: 'TALKIE_FALLBACK_VOICE',
  /** Trop de prises de parole, ou un débit hors des bornes. */
  RATE_LIMITED: 'TALKIE_RATE_LIMITED',
  /** Charge illisible (identifiant, encodage, fragment trop gros, ordre). */
  INVALID: 'TALKIE_INVALID',
  /** La prise de parole n'existe pas (finie, coupée) ou n'est pas la mienne. */
  NOT_FOUND: 'TALKIE_NOT_FOUND',
  /** Le serveur ne peut pas juger (lecture en panne) : rien ne passe. */
  UNAVAILABLE: 'TALKIE_UNAVAILABLE',
} as const;
export type TalkieErrorCode = (typeof TALKIE_ERROR_CODES)[keyof typeof TALKIE_ERROR_CODES];

/** `sender` : bouton relâché · `limit` : 15 s ou plafond atteint · `cut` : coupée (blocage, réglage, déconnexion). */
export const TALKIE_END_REASONS = ['sender', 'limit', 'cut'] as const;
export type TalkieEndReason = (typeof TALKIE_END_REASONS)[number];
