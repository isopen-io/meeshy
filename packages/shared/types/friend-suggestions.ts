import { z } from 'zod';

/**
 * Le contrat des suggestions d'amis du jour (#21314) — UNE forme pour la
 * passerelle (`GET /api/v1/directory/suggestions`), le web, iOS et Android.
 *
 * Chaque lecteur reçoit, par jour UTC, de `FRIEND_SUGGESTIONS_DAILY_MIN` à
 * `FRIEND_SUGGESTIONS_DAILY_MAX` personnes à ajouter, qui rejoignent celles des
 * jours précédents. La sélection du jour est stable toute la journée. Aucune présence ne voyage : les schémas sont stricts et
 * n'ont aucun champ pour elle, et aucune raison ne dépend de l'activité.
 */

export const FRIEND_SUGGESTIONS_DAILY_MIN = 1;
export const FRIEND_SUGGESTIONS_DAILY_MAX = 10;

/**
 * Les propositions s'ACCUMULENT (#26118) : la réponse porte les dernières
 * personnes proposées et encore disponibles, jusqu'à ce nombre, de la plus
 * récente à la plus ancienne. Une personne quitte la liste quand une demande,
 * un lien d'au moins Connaissance ou un message en tête-à-tête existe entre
 * elle et le lecteur, ou quand il l'écarte.
 */
export const FRIEND_SUGGESTIONS_POOL_MAX = 100;

/** Une personne ÉCARTÉE ne revient pas avant ce délai. */
export const FRIEND_SUGGESTION_COOLDOWN_DAYS = 14;

/**
 * Ce qui relie le lecteur à la personne proposée, de la raison la plus forte
 * à la plus faible. L'ordre de ce tableau EST l'ordre de force.
 * `close-circle-chain` : la personne est un Proche (ou Sang) d'un Proche d'un
 * Proche du lecteur — trois liens d'au moins Proche.
 */
export const FRIEND_SUGGESTION_REASON_KINDS = [
  'in-your-contacts',
  'has-you-in-contacts',
  'mutual-friends',
  'in-a-friends-contacts',
  'close-circle-chain',
  'shared-community',
  'shared-language',
] as const;

export const FriendSuggestionReasonKindSchema = z.enum(FRIEND_SUGGESTION_REASON_KINDS);
export type FriendSuggestionReasonKind = z.infer<typeof FriendSuggestionReasonKindSchema>;

export const FriendSuggestionReasonSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('in-your-contacts') }).strict(),
  z.object({ kind: z.literal('has-you-in-contacts') }).strict(),
  z.object({ kind: z.literal('mutual-friends'), count: z.number().int().positive() }).strict(),
  z.object({ kind: z.literal('in-a-friends-contacts'), count: z.number().int().positive() }).strict(),
  z.object({ kind: z.literal('close-circle-chain') }).strict(),
  z
    .object({
      kind: z.literal('shared-community'),
      count: z.number().int().positive(),
      communityName: z.string().nullable(),
    })
    .strict(),
  z.object({ kind: z.literal('shared-language'), languages: z.array(z.string()).min(1) }).strict(),
]);
export type FriendSuggestionReason = z.infer<typeof FriendSuggestionReasonSchema>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

const SuggestionDecorItemSchema = z
  .object({
    pack: z.string(),
    item: z.string(),
    origin: z.enum(['builtin', 'official', 'community']),
    contract: z.string().nullable(),
  })
  .strict();

/** Le décor équipé de la personne, tel que sa fiche publique le sert déjà (`profile-decor.ts`). */
export const FriendSuggestionDecorSchema = z
  .object({
    avatarRing: SuggestionDecorItemSchema.nullable(),
    banner: SuggestionDecorItemSchema.nullable(),
    bannerFrame: SuggestionDecorItemSchema.nullable(),
  })
  .strict();
export type FriendSuggestionDecor = z.infer<typeof FriendSuggestionDecorSchema>;

export const EMPTY_FRIEND_SUGGESTION_DECOR: FriendSuggestionDecor = { avatarRing: null, banner: null, bannerFrame: null };

/**
 * Une personne proposée, avec de quoi dessiner sa carte : ce que sa fiche
 * publique montre déjà (langues déclarées, bannière, couleur d'accent, décor),
 * et son pays seulement quand il diffère de celui du lecteur. Jamais de
 * présence.
 */
export const FriendSuggestionSchema = z
  .object({
    id: z.string(),
    username: z.string(),
    displayName: z.string(),
    avatarUrl: z.string().nullable(),
    reasons: z.array(FriendSuggestionReasonSchema).min(1),
    languages: z.array(z.string()).default([]),
    countryCode: z.string().length(2).nullable().default(null),
    bannerUrl: z.string().nullable().default(null),
    accentColor: z.string().nullable().default(null),
    profileDecor: FriendSuggestionDecorSchema.default(EMPTY_FRIEND_SUGGESTION_DECOR),
    /** Le jour UTC où la personne a été proposée ; absent ou `null` = un serveur, ou un cache, d'avant #26118. */
    suggestedOn: z.string().regex(DAY).nullish(),
  })
  .strict();
export type FriendSuggestion = z.infer<typeof FriendSuggestionSchema>;

export const FriendSuggestionsResponseSchema = z
  .object({
    day: z.string().regex(DAY),
    dailyLimit: z.number().int().min(FRIEND_SUGGESTIONS_DAILY_MIN).max(FRIEND_SUGGESTIONS_DAILY_MAX),
    refreshesAt: z.string(),
    suggestions: z.array(FriendSuggestionSchema).max(FRIEND_SUGGESTIONS_POOL_MAX),
  })
  .strict();
export type FriendSuggestionsResponse = z.infer<typeof FriendSuggestionsResponseSchema>;

const NETWORK_TIERS: readonly { readonly below: number; readonly quota: number }[] = [
  { below: 5, quota: 10 },
  { below: 20, quota: 6 },
  { below: 50, quota: 4 },
];
const ESTABLISHED_NETWORK_QUOTA = 2;
const PENDING_SENT_PER_STEP = 4;
const PLATFORM_USERS_PER_SUGGESTION = 50;

/** Certains jours, une ou deux personnes sans lien entrent dans la sélection. */
export const FRIEND_SUGGESTIONS_RANDOM_MAX = 2;
const RANDOM_PICKS_BY_DRAW = [0, 1, 1, 2] as const;

/**
 * Le nombre de personnes prises au hasard un jour donné, depuis un tirage
 * entier quelconque : aucune un jour sur quatre, une un jour sur deux, deux
 * un jour sur quatre.
 */
export function dailyRandomPickCount(draw: number): number {
  const index = Math.abs(Math.trunc(draw)) % RANDOM_PICKS_BY_DRAW.length;
  return RANDOM_PICKS_BY_DRAW[index] ?? 0;
}

/**
 * Le nombre de personnes à proposer aujourd'hui (décision du porteur,
 * 2026-12-02, #21319). Moins le lecteur a d'amis, plus il en reçoit ; des
 * demandes envoyées restées sans réponse le réduisent (une proposition de
 * moins par tranche de quatre) ; et la taille de la plateforme le plafonne
 * (une proposition par tranche de cinquante comptes), pour qu'une petite
 * plateforme ne soit pas épuisée en quelques jours.
 */
export function dailySuggestionQuota(params: {
  friendCount: number;
  pendingSentCount: number;
  platformUserCount?: number;
}): number {
  const friendCount = Math.max(0, params.friendCount);
  const pendingSentCount = Math.max(0, params.pendingSentCount);
  const base = NETWORK_TIERS.find((tier) => friendCount < tier.below)?.quota ?? ESTABLISHED_NETWORK_QUOTA;
  const reduced = base - Math.floor(pendingSentCount / PENDING_SENT_PER_STEP);
  const platformCap =
    params.platformUserCount === undefined
      ? FRIEND_SUGGESTIONS_DAILY_MAX
      : Math.ceil(Math.max(0, params.platformUserCount) / PLATFORM_USERS_PER_SUGGESTION);
  return Math.min(FRIEND_SUGGESTIONS_DAILY_MAX, Math.max(FRIEND_SUGGESTIONS_DAILY_MIN, Math.min(reduced, platformCap)));
}

/** Le jour UTC d'une sélection, `AAAA-MM-JJ`. */
export function friendSuggestionDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** La raison à AFFICHER quand il n'y a de place que pour une : la plus forte. */
export function primarySuggestionReason(reasons: readonly FriendSuggestionReason[]): FriendSuggestionReason | null {
  const strength = (reason: FriendSuggestionReason) => FRIEND_SUGGESTION_REASON_KINDS.indexOf(reason.kind);
  return [...reasons].sort((left, right) => strength(left) - strength(right))[0] ?? null;
}

const AGE_CLASS_CROSSING_KINDS: ReadonlySet<FriendSuggestionReasonKind> = new Set([
  'in-your-contacts',
  'has-you-in-contacts',
  'mutual-friends',
  'in-a-friends-contacts',
  'close-circle-chain',
]);

/**
 * Une personne d'une AUTRE classe d'âge (adulte, mineur, âge inconnu) ne se
 * propose que si un lien réel la relie au lecteur : un carnet (le sien ou
 * celui de l'autre), un ami commun, le carnet d'un ami, ou une chaîne de
 * Proches (décision du porteur, 2026-12-02). Une communauté ou une langue
 * partagée n'ouvrent pas ce croisement.
 */
export function mayCrossAgeClass(reasons: readonly FriendSuggestionReason[]): boolean {
  return reasons.some((reason) => AGE_CLASS_CROSSING_KINDS.has(reason.kind));
}
