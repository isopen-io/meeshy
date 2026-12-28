import { createHash } from 'node:crypto';
import {
  FRIEND_SUGGESTION_REASON_KINDS,
  mayCrossAgeClass,
  EMPTY_FRIEND_SUGGESTION_DECOR,
  type FriendSuggestion,
  type FriendSuggestionDecor,
  type FriendSuggestionReason,
  type FriendSuggestionReasonKind,
} from '@meeshy/shared/types/friend-suggestions';
import type { AgeClass } from '../onboarding/OnboardingService';

/**
 * La sélection du jour des suggestions d'amis (#21314), sans base.
 *
 * Aucune donnée d'activité n'entre ici : ni `isOnline`, ni `lastActiveAt`, ni
 * la récence d'un message. Le classement vient des raisons, et le départage
 * d'un hachage de (lecteur, candidat, jour) — un ordre servi qui dépendrait de
 * la présence la révélerait autant que le champ.
 */

export type SuggestionSignals = {
  readonly inViewerContacts: boolean;
  readonly hasViewerInContacts: boolean;
  readonly mutualFriendCount: number;
  /** Le nombre d'amis du lecteur dont le carnet contient le candidat. */
  readonly friendContactCount: number;
  /** Le candidat est un Proche d'un Proche d'un Proche du lecteur. */
  readonly closeCircleChain: boolean;
  readonly sharedCommunityCount: number;
  readonly sharedCommunityName: string | null;
  readonly fromGlobalRoom: boolean;
};

export const NO_SIGNAL: SuggestionSignals = {
  inViewerContacts: false,
  hasViewerInContacts: false,
  mutualFriendCount: 0,
  friendContactCount: 0,
  closeCircleChain: false,
  sharedCommunityCount: 0,
  sharedCommunityName: null,
  fromGlobalRoom: false,
};

export type DailyViewer = {
  readonly id: string;
  readonly languages: readonly string[];
  readonly ageClass: AgeClass;
};

export type DailyCandidate = {
  readonly id: string;
  readonly username: string;
  readonly displayName: string | null;
  readonly avatar: string | null;
  /** Ce que la fiche publique montre déjà ; absent = carte nue. */
  readonly look?: {
    readonly countryCode: string | null;
    readonly bannerUrl: string | null;
    readonly accentColor: string | null;
    readonly profileDecor: FriendSuggestionDecor;
  };
  readonly languages: readonly string[];
  readonly ageClass: AgeClass;
  readonly active: boolean;
  readonly signals: SuggestionSignals;
};

type ReasonWeight = { readonly base: number; readonly perCount: number; readonly countCap: number };

const REASON_WEIGHTS: Readonly<Record<FriendSuggestionReasonKind, ReasonWeight>> = {
  'in-your-contacts': { base: 1000, perCount: 0, countCap: 0 },
  'has-you-in-contacts': { base: 400, perCount: 0, countCap: 0 },
  'mutual-friends': { base: 150, perCount: 15, countCap: 10 },
  'in-a-friends-contacts': { base: 60, perCount: 6, countCap: 10 },
  'close-circle-chain': { base: 45, perCount: 0, countCap: 0 },
  'shared-community': { base: 20, perCount: 4, countCap: 5 },
  'shared-language': { base: 1, perCount: 0, countCap: 0 },
};

const countOf = (reason: FriendSuggestionReason): number => ('count' in reason ? reason.count : 0);

const reasonScore = (reason: FriendSuggestionReason): number => {
  const weight = REASON_WEIGHTS[reason.kind];
  return weight.base + weight.perCount * Math.min(countOf(reason), weight.countCap);
};

export const suggestionScore = (reasons: readonly FriendSuggestionReason[]): number =>
  reasons.reduce((total, reason) => total + reasonScore(reason), 0);

/** Le score des seuls signaux, avant que le profil (donc la langue) soit lu. */
export const signalScore = (signals: SuggestionSignals): number => suggestionScore(signalReasons(signals));

export const tieBreakKey = (viewerId: string, candidateId: string, day: string): string =>
  createHash('sha256').update(`${viewerId}:${candidateId}:${day}`).digest('hex');

/** Où commence, ce jour-là, la fenêtre que ce lecteur lit parmi `size` lignes. Stable toute la journée. */
export const dailyOffset = (viewerId: string, day: string, size: number): number =>
  Number.parseInt(tieBreakKey(viewerId, 'random-window', day).slice(0, 8), 16) % size;

function signalReasons(signals: SuggestionSignals): FriendSuggestionReason[] {
  return [
    ...(signals.inViewerContacts ? [{ kind: 'in-your-contacts' as const }] : []),
    ...(signals.hasViewerInContacts ? [{ kind: 'has-you-in-contacts' as const }] : []),
    ...(signals.mutualFriendCount > 0 ? [{ kind: 'mutual-friends' as const, count: signals.mutualFriendCount }] : []),
    ...(signals.friendContactCount > 0
      ? [{ kind: 'in-a-friends-contacts' as const, count: signals.friendContactCount }]
      : []),
    ...(signals.closeCircleChain ? [{ kind: 'close-circle-chain' as const }] : []),
    ...(signals.sharedCommunityCount > 0
      ? [
          {
            kind: 'shared-community' as const,
            count: signals.sharedCommunityCount,
            communityName: signals.sharedCommunityName,
          },
        ]
      : []),
  ];
}

const strengthOf = (reason: FriendSuggestionReason): number => FRIEND_SUGGESTION_REASON_KINDS.indexOf(reason.kind);

export function suggestionReasons(viewerLanguages: readonly string[], candidate: DailyCandidate): FriendSuggestionReason[] {
  const shared = viewerLanguages.filter((language) => candidate.languages.includes(language));
  return [
    ...signalReasons(candidate.signals),
    ...(shared.length > 0 ? [{ kind: 'shared-language' as const, languages: shared }] : []),
  ].sort((left, right) => strengthOf(left) - strengthOf(right));
}

function isEligible(params: {
  viewer: DailyViewer;
  candidate: DailyCandidate;
  reasons: readonly FriendSuggestionReason[];
  excludedIds: ReadonlySet<string>;
}): boolean {
  const { viewer, candidate, reasons, excludedIds } = params;
  return (
    candidate.id !== viewer.id &&
    candidate.active &&
    !excludedIds.has(candidate.id) &&
    reasons.length > 0 &&
    (candidate.ageClass === viewer.ageClass || mayCrossAgeClass(reasons))
  );
}

const served = (candidate: DailyCandidate, reasons: readonly FriendSuggestionReason[], suggestedOn: string): FriendSuggestion => ({
  id: candidate.id,
  username: candidate.username,
  displayName: candidate.displayName || candidate.username,
  avatarUrl: candidate.avatar ?? null,
  reasons: [...reasons],
  languages: [...candidate.languages],
  countryCode: candidate.look?.countryCode ?? null,
  bannerUrl: candidate.look?.bannerUrl ?? null,
  accentColor: candidate.look?.accentColor ?? null,
  profileDecor: candidate.look?.profileDecor ?? EMPTY_FRIEND_SUGGESTION_DECOR,
  suggestedOn,
});

/**
 * Les personnes à proposer aujourd'hui, de la plus liée à la moins liée. Une
 * autre classe d'âge ne passe que par `mayCrossAgeClass` ; `excludedIds` porte
 * ce que la base a déjà tranché (amis, demandes, blocages, personnes écartées).
 * `deferredIds` porte les personnes déjà proposées puis sorties de la file des
 * cent dernières : elles passent après toute personne jamais proposée.
 * `randomIds` porte les personnes tirées au hasard, sans lien : elles ne
 * prennent que leurs `randomSlots` places, en fin de liste, et laissent
 * toujours une place à une personne liée.
 */
export function selectDailySuggestions(params: {
  viewer: DailyViewer;
  candidates: readonly DailyCandidate[];
  excludedIds: ReadonlySet<string>;
  day: string;
  quota: number;
  deferredIds?: ReadonlySet<string>;
  randomIds?: ReadonlySet<string>;
  randomSlots?: number;
}): FriendSuggestion[] {
  const { viewer, candidates, excludedIds, day } = params;
  const quota = Math.max(0, params.quota);
  const deferredIds = params.deferredIds ?? new Set<string>();
  const randomIds = params.randomIds ?? new Set<string>();
  const ranked = candidates
    .map((candidate) => ({ candidate, reasons: suggestionReasons(viewer.languages, candidate) }))
    .filter(({ candidate, reasons }) => isEligible({ viewer, candidate, reasons, excludedIds }))
    .map(({ candidate, reasons }) => ({
      candidate,
      reasons,
      deferred: deferredIds.has(candidate.id) ? 1 : 0,
      score: suggestionScore(reasons),
      tieBreak: tieBreakKey(viewer.id, candidate.id, day),
    }))
    .sort(
      (left, right) =>
        left.deferred - right.deferred || right.score - left.score || left.tieBreak.localeCompare(right.tieBreak),
    );
  const linked = ranked.filter(({ candidate }) => !randomIds.has(candidate.id));
  const random = ranked
    .filter(({ candidate }) => randomIds.has(candidate.id))
    .sort((left, right) => left.tieBreak.localeCompare(right.tieBreak));
  const randomTaken = Math.min(params.randomSlots ?? 0, random.length, Math.max(0, quota - Math.min(1, linked.length)));
  return [...linked.slice(0, quota - randomTaken), ...random.slice(0, randomTaken)].map(({ candidate, reasons }) =>
    served(candidate, reasons, day),
  );
}

/**
 * La relecture du journal : l'ordre, le jour et les raisons sont ceux qui ont
 * été écrits, et seul ce qui est encore éligible MAINTENANT est servi.
 */
export function keepStillEligible(params: {
  viewer: DailyViewer;
  journal: readonly { readonly candidate: DailyCandidate; readonly reasons: readonly FriendSuggestionReason[]; readonly day: string }[];
  excludedIds: ReadonlySet<string>;
}): FriendSuggestion[] {
  const { viewer, journal, excludedIds } = params;
  return journal
    .filter(({ candidate, reasons }) => isEligible({ viewer, candidate, reasons, excludedIds }))
    .map(({ candidate, reasons, day }) => served(candidate, reasons, day));
}
