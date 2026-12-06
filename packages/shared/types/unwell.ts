/**
 * « JE NE ME SENS PAS BIEN » — d'un geste, je préviens mes Sangs (#18749, SAN-02 du catalogue
 * `docs/specs/cercles/etat-du-telephone.md`). Donnée de santé PAR NATURE (art. 9 RGPD, analyse de
 * conformité du 2026-11-30) : rien n'est collecté ni servi sans l'ACCORD EXPLICITE, versionné et PROPRE
 * de la personne (`User.unwellAlertConsentedAt`, `UNWELL_CONSENT_VERSION`, jamais celui de la chute ni du
 * sommeil), refusé sous `UNWELL_CONSENT_MINIMUM_AGE` ans déclarés. Une fois l'accord donné, chaque Sang
 * est servi par défaut et chacun peut être exclu (`unwellShared`, tri-état) ; ni pacte ni verrou.
 *
 * 1. Saisie MANUELLE seulement, un état fermé, aucun texte libre : `POST /me/health/unwell { state: 'unwell' }`,
 *    et « Ça va mieux » par `DELETE /me/health/unwell` ;
 * 2. le serveur garde l'état courant seul (Redis scellé, 12 h au plus, aucun historique des malaises) ;
 * 3. chaque Sang autorisé reçoit `unwell:declared` dans `user:<lecteur>` (le début TRONQUÉ À LA MINUTE),
 *    l'annonce SyncPill s'il est en conversation avec l'émetteur, et un push NEUTRE — « {nom} a besoin
 *    de toi » / « Ouvre Meeshy », jamais un mot de santé sur l'écran verrouillé ; `unwell:cleared` retire l'état.
 *
 * Jamais un message de conversation. Les schémas DESCENDANTS tolèrent une annonce ou une raison inconnue.
 */
import { z } from 'zod';

export type UnwellConfig = {
  /** L'état cesse d'être servi et gardé au plus ce délai après la déclaration. */
  readonly stateTtlMinutes: number;
  /** Au-delà de ce nombre de déclarations poussées sur 24 h glissantes, l'état se sert sans push (anti-abus). */
  readonly maxPushesPerDay: number;
};

export const UNWELL_CONFIG: UnwellConfig = {
  stateTtlMinutes: 720,
  maxPushesPerDay: 3,
};

/** La version du texte d'accord : un texte changé se reconsent (le client compare `consentVersion`). */
export const UNWELL_CONSENT_VERSION = '2026-11-30';

/** Sous cet âge DÉCLARÉ, l'accord est refusé (`UNWELL_CONSENT_MINOR`) : art. 8 RGPD, seuil français. */
export const UNWELL_CONSENT_MINIMUM_AGE = 15;

/**
 * Les types des pushs, NEUTRES : la charge APNs/FCM traverse Apple et Google, et rien n'y dit la santé.
 * Aucune ligne `Notification` : rien du malaise ne survit à l'état.
 */
export const CIRCLE_SIGNAL_PUSH_TYPE = 'circle_signal' as const;
export const CIRCLE_SIGNAL_CLEARED_PUSH_TYPE = 'circle_signal_cleared' as const;

/** `better` : « Ça va mieux » ; `withdrawn` : l'état ne vous est plus servi (accord ou accès retiré). L'expiration est silencieuse. */
export const UNWELL_CLEARED_REASONS = ['better', 'withdrawn'] as const;
export type UnwellClearedReason = (typeof UNWELL_CLEARED_REASONS)[number];

const objectId = z.string().regex(/^[0-9a-f]{24}$/i);
const instant = z.iso.datetime({ offset: true });

/** La déclaration : un état FERMÉ, rien d'autre — ni texte, ni symptôme, ni heure. */
export const unwellDeclareSchema = z.object({ state: z.literal('unwell') }).strict();
export type UnwellDeclare = z.infer<typeof unwellDeclareSchema>;

/** L'accord GLOBAL et explicite (avec la version lue), ou son retrait (200, jamais 409 : il efface tout). */
export const unwellConsentUpdateSchema = z.union([
  z.object({ consented: z.literal(true), version: z.string().min(1).max(32) }).strict(),
  z.object({ consented: z.literal(false) }).strict(),
]);
export type UnwellConsentUpdate = z.infer<typeof unwellConsentUpdateSchema>;
export type UnwellConsentSettings = { readonly consentedAt: string | null; readonly consentVersion: string | null; readonly currentVersion: string };

/** Réglage PAR PERSONNE : servi par défaut au Sang une fois l'accord global donné, et retirable (jamais verrouillé). */
export const unwellPersonSettingsUpdateSchema = z.object({ shared: z.boolean() }).strict();
export type UnwellPersonSettings = { readonly userId: string; readonly shared: boolean };

export const unwellAnnouncementSchema = z.object({ kind: z.literal('declared'), at: instant });
export type UnwellAnnouncement = { readonly kind: 'declared'; readonly at: string };

/** L'état servi à UN Sang : depuis quand (à la minute), et quand il cesse d'être servi. */
export const unwellStateSchema = z.object({ userId: objectId, since: instant, expiresAt: instant });
export type UnwellState = { readonly userId: string; readonly since: string; readonly expiresAt: string };

/** `unwell:declared` — à un Sang, dans `user:<lecteur>` ; l'annonce seulement s'il est en conversation avec l'émetteur. */
export const unwellDeclaredEventDataSchema = z.object({ userId: objectId, state: unwellStateSchema, announcement: unwellAnnouncementSchema.optional().catch(undefined) });
export type UnwellDeclaredEventData = { readonly userId: string; readonly state: UnwellState; readonly announcement?: UnwellAnnouncement };

/** `unwell:cleared` — « Ça va mieux », ou l'état ne vous est plus servi : il disparaît. */
export const unwellClearedEventDataSchema = z.object({ userId: objectId, reason: z.enum(UNWELL_CLEARED_REASONS).optional().catch(undefined) });
export type UnwellClearedEventData = { readonly userId: string; readonly reason?: UnwellClearedReason };

export const unwellSnapshotSchema = z.object({ items: z.array(unwellStateSchema) });
export type UnwellSnapshot = { readonly items: readonly UnwellState[] };

/**
 * L'accusé d'une déclaration, pour l'émetteur (« envoyé à N Sangs ») : `recorded: false` quand un état
 * était déjà déclaré (rien n'est repoussé) ; `servedCount`, le nombre de Sangs qui le voient.
 */
export type UnwellDeclareAck = { readonly recorded: boolean; readonly since: string; readonly expiresAt: string; readonly servedCount: number };

/** L'accusé de « Ça va mieux » : `cleared: false` quand aucun état n'était déclaré. */
export type UnwellClearAck = { readonly cleared: boolean };
