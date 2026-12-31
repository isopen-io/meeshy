import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { z } from 'zod';
import {
  FRIEND_SUGGESTIONS_POOL_MAX,
  FRIEND_SUGGESTION_COOLDOWN_DAYS,
  FriendSuggestionReasonSchema,
  dailyRandomPickCount,
  EMPTY_FRIEND_SUGGESTION_DECOR,
  dailySuggestionQuota,
  friendSuggestionDay,
  type FriendSuggestion,
  type FriendSuggestionReason,
  type FriendSuggestionsResponse,
} from '@meeshy/shared/types/friend-suggestions';
import { blockedIdsAroundViewer, contactLookupScope } from '../ContactDirectoryService';
import { servedProfileAccentColor } from '@meeshy/shared/utils/profile-accent';
import { servedProfileDecor } from '../appearance/profileDecor';
import { startupPackIndex } from '../packs/PackIndex';
import { directlyWrittenAmong } from '../conversations/directExchange';
import { amisAcceptes, amisEnCommunParCompte, dejaLiesParmi } from '../friendship';
import { ageClassOf, findGlobalConversationId, recentGlobalRoomSenderIds } from '../onboarding/OnboardingService';
import { keepDiscoverable } from '../profile-discoverability';
import {
  NO_SIGNAL,
  keepStillEligible,
  selectDailySuggestions,
  signalScore,
  dailyOffset,
  tieBreakKey,
  type DailyCandidate,
  type DailyViewer,
  type SuggestionSignals,
} from './dailySelection';
import { activeMembers, openCommunities } from '../community-activity-reads';

/**
 * Les suggestions d'amis du jour (#21314) : la collecte BORNÉE des candidats,
 * et le journal `FriendSuggestion` qui tient la sélection stable toute la
 * journée UTC et porte le délai de retour. La sélection elle-même est pure
 * (`dailySelection.ts`).
 *
 * Les propositions s'ACCUMULENT (#26118) : la réponse est la file des cent
 * dernières personnes journalisées encore disponibles, celles du jour en tête.
 *
 * Chaque source est UNE requête plafonnée, quel que soit le nombre de
 * candidats : aucune lecture par candidat.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** Les amis du lecteur lus : au-delà de 50 le quota ne bouge plus. */
const FRIENDS_SCAN = 200;
/** Les amis dont on lit les liens et le carnet pour les signaux de second rang. */
const FRIENDS_GRAPH_SCAN = 100;
const CONTACT_ROWS_SCAN = 500;
const FRIEND_LINK_ROWS_SCAN = 2000;
const FRIEND_CONTACT_ROWS_SCAN = 2000;
const COMMUNITIES_SCAN = 30;
const COMMUNITY_MEMBER_ROWS_SCAN = 2000;
/** Les candidats dont le profil est lu, les plus liés d'abord. */
const CANDIDATE_PROFILES_SCAN = 300;
const JOURNAL_ROWS_SCAN = 500;
/** Les comptes d'une langue du lecteur parmi lesquels le hasard tire, une fenêtre par jour. */
const RANDOM_POOL_SCAN = 300;
const RANDOM_CANDIDATES_PER_SLOT = 10;
const UNIQUE_VIOLATION = 'P2002';

type FriendSuggestionDb = Pick<
  PrismaClient,
  | 'user'
  | 'userContact'
  | 'userRelation'
  | 'friendRequest'
  | 'communityMember'
  | 'community'
  | 'conversation'
  | 'message'
  | 'participant'
  | 'friendSuggestion'
  | 'userPreferences'
  | 'userPreference'
  | '$runCommandRaw'
>;

const PROFILE_SELECT = {
  id: true,
  username: true,
  displayName: true,
  avatar: true,
  birthDate: true,
  systemLanguage: true,
  regionalLanguage: true,
  registrationCountry: true,
  banner: true,
  profileAccentColor: true,
  equippedAvatarRing: true,
  equippedBanner: true,
  equippedBannerFrame: true,
} as const;

type ProfileRow = {
  id: string;
  username: string;
  displayName: string | null;
  avatar: string | null;
  birthDate: Date | null;
  systemLanguage: string;
  regionalLanguage: string | null;
  registrationCountry?: string | null;
  banner?: string | null;
  profileAccentColor?: string | null;
  equippedAvatarRing?: string | null;
  equippedBanner?: string | null;
  equippedBannerFrame?: string | null;
};

const COUNTRY_CODE = /^[A-Za-z]{2}$/;

/** Le pays d'une personne proposée ne se dit que s'il diffère de celui du lecteur. */
const countryWorthShowing = (candidate: string | null | undefined, viewer: string | null): string | null => {
  if (!candidate || !COUNTRY_CODE.test(candidate)) return null;
  const code = candidate.toUpperCase();
  return code === viewer ? null : code;
};

type JournalRow = {
  id: string;
  suggestedUserId: string;
  day: string;
  rank: number;
  reasons: unknown;
  dismissedAt: Date | null;
};

type ViewerContext = {
  readonly viewer: DailyViewer;
  readonly friendIds: readonly string[];
  readonly blockedIds: readonly string[];
  readonly quota: number;
  readonly now: Date;
  readonly country: string | null;
};

const JOURNAL_SELECT = { id: true, suggestedUserId: true, day: true, rank: true, reasons: true, dismissedAt: true } as const;

export type DismissOutcome = 'dismissed' | 'not-found';

const JournaledReasonsSchema = z.array(FriendSuggestionReasonSchema);

const languagesOf = (row: { systemLanguage: string; regionalLanguage: string | null }): string[] => [
  ...new Set([row.systemLanguage, row.regionalLanguage].filter((language): language is string => Boolean(language))),
];

const journaledReasons = (value: unknown): FriendSuggestionReason[] => {
  const parsed = JournaledReasonsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
};

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === UNIQUE_VIOLATION;

const nextUtcMidnight = (now: Date): string =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();

const countById = (ids: readonly string[]): Map<string, number> =>
  ids.reduce((counts, id) => counts.set(id, (counts.get(id) ?? 0) + 1), new Map<string, number>());

const distinctPairs = (pairs: readonly (readonly [string, string])[]): string[] =>
  [...new Set(pairs.map(([candidateId, sourceId]) => `${candidateId}:${sourceId}`))].map((pair) => pair.split(':')[0] ?? '');

type RawSignals = {
  readonly inViewerContacts: readonly string[];
  readonly hasViewerInContacts: readonly string[];
  readonly mutualFriends: ReadonlyMap<string, number>;
  readonly friendContacts: ReadonlyMap<string, number>;
  readonly closeChain: ReadonlySet<string>;
  readonly communities: ReadonlyMap<string, { readonly count: number; readonly name: string | null }>;
};

function mergeSignals(raw: RawSignals): Map<string, SuggestionSignals> {
  const inContacts = new Set(raw.inViewerContacts);
  const hasViewer = new Set(raw.hasViewerInContacts);
  const ids = new Set([...inContacts, ...hasViewer, ...raw.mutualFriends.keys(), ...raw.friendContacts.keys(), ...raw.closeChain, ...raw.communities.keys()]);
  return new Map(
    [...ids].map((id) => [
      id,
      {
        ...NO_SIGNAL,
        inViewerContacts: inContacts.has(id),
        hasViewerInContacts: hasViewer.has(id),
        mutualFriendCount: raw.mutualFriends.get(id) ?? 0,
        friendContactCount: raw.friendContacts.get(id) ?? 0,
        closeCircleChain: raw.closeChain.has(id),
        sharedCommunityCount: raw.communities.get(id)?.count ?? 0,
        sharedCommunityName: raw.communities.get(id)?.name ?? null,
      },
    ]),
  );
}

export type RandomPickCount = (viewerId: string, day: string) => number;

const hashedRandomPickCount: RandomPickCount = (viewerId, day) =>
  dailyRandomPickCount(Number.parseInt(tieBreakKey(viewerId, 'random-picks', day).slice(0, 8), 16));

export class FriendSuggestionService {
  constructor(
    private readonly prisma: FriendSuggestionDb,
    private readonly randomPickCount: RandomPickCount = hashedRandomPickCount,
  ) {}

  async today(viewerId: string, now: Date = new Date()): Promise<FriendSuggestionsResponse | null> {
    const context = await this.viewerContext(viewerId, now);
    if (!context) return null;

    const day = friendSuggestionDay(now);
    const [journal, dismissedIds] = await Promise.all([this.journalByPerson(viewerId), this.recentlyDismissedIds(viewerId, now)]);
    const dismissed = new Set(dismissedIds);
    const waiting = await this.stillAvailable(
      context,
      journal.filter((row) => !row.dismissedAt && !dismissed.has(row.suggestedUserId)),
    );
    const available = waiting.slice(0, FRIEND_SUGGESTIONS_POOL_MAX);
    const fresh = journal.some((row) => row.day === day)
      ? []
      : await this.selectAndJournal(context, {
          day,
          leftOutIds: [...dismissedIds, ...available.map((suggestion) => suggestion.id)],
          deferredIds: waiting.slice(FRIEND_SUGGESTIONS_POOL_MAX).map((suggestion) => suggestion.id),
        });

    return {
      day,
      dailyLimit: context.quota,
      refreshesAt: nextUtcMidnight(now),
      suggestions: [...fresh, ...available].slice(0, FRIEND_SUGGESTIONS_POOL_MAX),
    };
  }

  /**
   * Écarte une personne proposée : elle sort de la file et ne
   * revient pas avant le délai, compté depuis ce geste. Idempotent.
   */
  async dismiss(viewerId: string, suggestedUserId: string, now: Date = new Date()): Promise<DismissOutcome> {
    const [latest] = await this.prisma.friendSuggestion.findMany({
      where: { userId: viewerId, suggestedUserId },
      orderBy: { day: 'desc' },
      take: 1,
      select: { id: true, dismissedAt: true },
    });
    if (!latest) return 'not-found';
    if (latest.dismissedAt) return 'dismissed';
    await this.prisma.friendSuggestion.update({ where: { id: latest.id }, data: { dismissedAt: now } });
    return 'dismissed';
  }

  private async viewerContext(viewerId: string, now: Date): Promise<ViewerContext | null> {
    const row = await this.prisma.user.findUnique({ where: { id: viewerId }, select: PROFILE_SELECT });
    if (!row) return null;
    const [friendIds, blockedIds, pendingSentCount, platformUserCount] = await Promise.all([
      amisAcceptes(this.prisma, viewerId, { limit: FRIENDS_SCAN }),
      blockedIdsAroundViewer(this.prisma, viewerId),
      this.prisma.friendRequest.count({ where: { senderId: viewerId, status: 'pending' } }),
      this.prisma.user.count({ where: contactLookupScope({ blockedRelatedIds: [] }) }),
    ]);
    return {
      viewer: { id: row.id, languages: languagesOf(row), ageClass: ageClassOf(row.birthDate, now) },
      friendIds,
      blockedIds,
      quota: dailySuggestionQuota({ friendCount: friendIds.length, pendingSentCount, platformUserCount }),
      now,
      country: row.registrationCountry?.toUpperCase() ?? null,
    };
  }

  /**
   * Le journal, une ligne par personne : la plus récente, qui dit si elle est
   * écartée. Du jour le plus récent au plus ancien, puis dans l'ordre servi.
   */
  private async journalByPerson(viewerId: string): Promise<JournalRow[]> {
    const rows: JournalRow[] = await this.prisma.friendSuggestion.findMany({
      where: { userId: viewerId },
      orderBy: { day: 'desc' },
      select: JOURNAL_SELECT,
      take: JOURNAL_ROWS_SCAN,
    });
    const ordered = [...rows].sort((left, right) => right.day.localeCompare(left.day) || left.rank - right.rank);
    const latest = ordered.reduce(
      (byPerson, row) => (byPerson.has(row.suggestedUserId) ? byPerson : byPerson.set(row.suggestedUserId, row)),
      new Map<string, JournalRow>(),
    );
    return [...latest.values()];
  }

  private async recentlyDismissedIds(viewerId: string, now: Date): Promise<string[]> {
    const rows = await this.prisma.friendSuggestion.findMany({
      where: { userId: viewerId, dismissedAt: { gte: new Date(now.getTime() - FRIEND_SUGGESTION_COOLDOWN_DAYS * DAY_MS) } },
      select: { suggestedUserId: true },
      take: JOURNAL_ROWS_SCAN,
    });
    return [...new Set(rows.map((row) => row.suggestedUserId))];
  }

  private async stillAvailable(context: ViewerContext, rows: readonly JournalRow[]): Promise<FriendSuggestion[]> {
    const signals = new Map(rows.map((row) => [row.suggestedUserId, NO_SIGNAL]));
    const { candidates, excludedIds } = await this.loadCandidates(context, signals);
    const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
    return keepStillEligible({
      viewer: context.viewer,
      journal: rows.flatMap((row) => {
        const candidate = byId.get(row.suggestedUserId);
        return candidate ? [{ candidate, reasons: journaledReasons(row.reasons), day: row.day }] : [];
      }),
      excludedIds,
    });
  }

  private async selectAndJournal(
    context: ViewerContext,
    params: { day: string; leftOutIds: readonly string[]; deferredIds: readonly string[] },
  ): Promise<FriendSuggestion[]> {
    const { viewer } = context;
    const { day, leftOutIds } = params;
    const deferredIds = new Set(params.deferredIds);
    const signals = await this.candidateSignals(context);
    const skipped = new Set([viewer.id, ...context.friendIds, ...context.blockedIds, ...leftOutIds]);
    const strongest = [...signals]
      .filter(([id]) => !skipped.has(id))
      .map(([id, signal]) => ({
        id,
        signal,
        deferred: deferredIds.has(id) ? 1 : 0,
        score: signalScore(signal),
        tieBreak: tieBreakKey(viewer.id, id, day),
      }))
      .sort(
        (left, right) =>
          left.deferred - right.deferred || right.score - left.score || left.tieBreak.localeCompare(right.tieBreak),
      )
      .slice(0, CANDIDATE_PROFILES_SCAN);

    const randomSlots = this.randomPickCount(viewer.id, day);
    const randomIds = await this.randomPool(context, {
      day,
      slots: randomSlots,
      skippedIds: new Set([...skipped, ...deferredIds, ...signals.keys()]),
    });
    const { candidates, excludedIds } = await this.loadCandidates(
      context,
      new Map([
        ...[...randomIds].map((id) => [id, NO_SIGNAL] as const),
        ...strongest.map(({ id, signal }) => [id, signal] as const),
      ]),
    );
    leftOutIds.forEach((id) => excludedIds.add(id));
    const suggestions = selectDailySuggestions({
      viewer,
      candidates,
      excludedIds,
      day,
      quota: context.quota,
      deferredIds,
      randomIds,
      randomSlots,
    });
    await this.journal(viewer.id, day, suggestions);
    return suggestions;
  }

  /**
   * Des comptes sans lien avec le lecteur, d'une de ses langues, tirés par le
   * hachage du jour — jamais par l'activité. Ni déjà proposés, ni écartés. La
   * fenêtre lue change chaque jour : tous les comptes deviennent atteignables.
   */
  private async randomPool(
    context: ViewerContext,
    params: { day: string; slots: number; skippedIds: ReadonlySet<string> },
  ): Promise<Set<string>> {
    const { viewer } = context;
    if (params.slots <= 0 || viewer.languages.length === 0) return new Set();
    const eligibleIds = await this.dailyWindowOfSpeakers(viewer, params.day);
    return new Set(
      eligibleIds
        .filter((id) => !params.skippedIds.has(id))
        .sort((left, right) =>
          tieBreakKey(viewer.id, left, params.day).localeCompare(tieBreakKey(viewer.id, right, params.day)),
        )
        .slice(0, params.slots * RANDOM_CANDIDATES_PER_SLOT),
    );
  }

  /** La fenêtre du jour, en boucle : elle reprend au début de l'annuaire quand elle en dépasse la fin. */
  private async dailyWindowOfSpeakers(viewer: ViewerContext['viewer'], day: string): Promise<string[]> {
    const where = {
      ...contactLookupScope({ blockedRelatedIds: [] }),
      OR: [{ systemLanguage: { in: [...viewer.languages] } }, { regionalLanguage: { in: [...viewer.languages] } }],
    };
    const window = (skip: number, take: number) =>
      this.prisma.user.findMany({ where, select: { id: true }, orderBy: { id: 'asc' }, skip, take });

    const eligibleCount = await this.prisma.user.count({ where });
    const start = eligibleCount > RANDOM_POOL_SCAN ? dailyOffset(viewer.id, day, eligibleCount) : 0;
    const tail = await window(start, RANDOM_POOL_SCAN);
    const head = start > 0 && tail.length < RANDOM_POOL_SCAN ? await window(0, RANDOM_POOL_SCAN - tail.length) : [];
    return [...new Set([...tail, ...head].map((row) => row.id))];
  }

  private async journal(viewerId: string, day: string, suggestions: readonly FriendSuggestion[]): Promise<void> {
    if (suggestions.length === 0) return;
    try {
      await this.prisma.friendSuggestion.createMany({
        data: suggestions.map((suggestion, rank) => ({
          userId: viewerId,
          suggestedUserId: suggestion.id,
          day,
          rank,
          reasons: suggestion.reasons,
        })),
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }

  /**
   * Les profils encore proposables parmi `signals` : comptes actifs, hors
   * blocage, trouvables ; et ce qui les exclut côté lien (ami, Connaissance,
   * demande existante quel que soit son statut, message en tête-à-tête).
   */
  private async loadCandidates(
    context: ViewerContext,
    signals: ReadonlyMap<string, SuggestionSignals>,
  ): Promise<{ candidates: DailyCandidate[]; excludedIds: Set<string> }> {
    const { viewer } = context;
    const blocked = new Set(context.blockedIds);
    const ids = [...signals.keys()].filter((id) => id !== viewer.id && !blocked.has(id));
    const excludedIds = new Set([...context.friendIds, ...context.blockedIds]);
    if (ids.length === 0) return { candidates: [], excludedIds };

    const [rows, requests, knownIds, writtenIds] = await Promise.all([
      this.prisma.user.findMany({
        where: { ...contactLookupScope({ blockedRelatedIds: [] }), id: { in: ids } },
        select: PROFILE_SELECT,
      }),
      this.prisma.friendRequest.findMany({
        where: {
          OR: [
            { senderId: viewer.id, receiverId: { in: ids } },
            { receiverId: viewer.id, senderId: { in: ids } },
          ],
        },
        select: { senderId: true, receiverId: true },
      }),
      dejaLiesParmi(this.prisma, viewer.id, ids),
      directlyWrittenAmong(this.prisma, viewer.id, ids),
    ]);
    [...knownIds, ...writtenIds].forEach((id) => excludedIds.add(id));
    requests.forEach((request) => excludedIds.add(request.senderId === viewer.id ? request.receiverId : request.senderId));

    const discoverable: ProfileRow[] = await keepDiscoverable(this.prisma, viewer.id, rows);
    return {
      candidates: discoverable.map((row) => ({
        id: row.id,
        username: row.username,
        displayName: row.displayName,
        avatar: row.avatar,
        look: {
          countryCode: countryWorthShowing(row.registrationCountry, context.country),
          bannerUrl: row.banner ?? null,
          accentColor: servedProfileAccentColor(row.profileAccentColor),
          profileDecor: {
            ...EMPTY_FRIEND_SUGGESTION_DECOR,
            ...servedProfileDecor(startupPackIndex(), {
              equippedAvatarRing: row.equippedAvatarRing,
              equippedBanner: row.equippedBanner,
              equippedBannerFrame: row.equippedBannerFrame,
            }),
          },
        },
        languages: languagesOf(row),
        ageClass: ageClassOf(row.birthDate, context.now),
        active: true,
        signals: signals.get(row.id) ?? NO_SIGNAL,
      })),
      excludedIds,
    };
  }

  private async candidateSignals(context: ViewerContext): Promise<Map<string, SuggestionSignals>> {
    const viewerId = context.viewer.id;
    const graphFriends = context.friendIds.slice(0, FRIENDS_GRAPH_SCAN);
    const [inViewerContacts, hasViewerInContacts, mutualFriends, friendContacts, closeChain, communities] = await Promise.all([
      this.matchedContactsOf(viewerId),
      this.ownersWhoHave(viewerId),
      amisEnCommunParCompte(this.prisma, graphFriends, { limit: FRIEND_LINK_ROWS_SCAN }),
      this.contactsOfFriends(graphFriends),
      this.closeCircleChain(viewerId),
      this.coMembers(viewerId),
    ]);
    const signals = mergeSignals({ inViewerContacts, hasViewerInContacts, mutualFriends, friendContacts, closeChain, communities });
    signals.delete(viewerId);
    return signals.size > 0 ? signals : this.globalRoomFallback(viewerId, context.now);
  }

  private async matchedContactsOf(viewerId: string): Promise<string[]> {
    const rows = await this.prisma.userContact.findMany({
      where: { ownerId: viewerId, matchedUserId: { not: null } },
      select: { matchedUserId: true },
      take: CONTACT_ROWS_SCAN,
    });
    return rows.flatMap((row) => (row.matchedUserId ? [row.matchedUserId] : []));
  }

  private async ownersWhoHave(viewerId: string): Promise<string[]> {
    const rows = await this.prisma.userContact.findMany({
      where: { matchedUserId: viewerId },
      select: { ownerId: true },
      take: CONTACT_ROWS_SCAN,
    });
    return rows.map((row) => row.ownerId);
  }

  /** Les Proches (ou Sang) des Proches des Proches du lecteur : trois liens d'au moins Proche. */
  private async closeCircleChain(viewerId: string): Promise<Set<string>> {
    const closeOf = async (ids: readonly string[]): Promise<string[]> => [
      ...(await amisEnCommunParCompte(this.prisma, ids.slice(0, FRIENDS_GRAPH_SCAN), {
        limit: FRIEND_LINK_ROWS_SCAN,
        prochesSeulement: true,
      })).keys(),
    ];
    const first = await closeOf([viewerId]);
    const nearer = new Set([viewerId, ...first]);
    const second = (await closeOf(first)).filter((id) => !nearer.has(id));
    const third = await closeOf(second);
    return new Set(third.filter((id) => !nearer.has(id) && !second.includes(id)));
  }

  /** Par candidat, le nombre d'amis du lecteur dont le carnet le contient. */
  private async contactsOfFriends(friendIds: readonly string[]): Promise<Map<string, number>> {
    if (friendIds.length === 0) return new Map();
    const rows = await this.prisma.userContact.findMany({
      where: { ownerId: { in: [...friendIds] }, matchedUserId: { not: null } },
      select: { ownerId: true, matchedUserId: true },
      take: FRIEND_CONTACT_ROWS_SCAN,
    });
    return countById(
      distinctPairs(rows.flatMap((row) => (row.matchedUserId ? [[row.matchedUserId, row.ownerId] as const] : []))),
    );
  }

  private async coMembers(viewerId: string): Promise<Map<string, { count: number; name: string | null }>> {
    const memberships = await this.prisma.communityMember.findMany({
      where: { userId: viewerId, ...activeMembers },
      select: { communityId: true },
      take: COMMUNITIES_SCAN,
    });
    const communityIds = [...new Set(memberships.map((membership) => membership.communityId))];
    if (communityIds.length === 0) return new Map();

    const [communities, members] = await Promise.all([
      this.prisma.community.findMany({ where: { id: { in: communityIds }, ...openCommunities }, select: { id: true, name: true } }),
      this.prisma.communityMember.findMany({
        where: { communityId: { in: communityIds }, ...activeMembers, userId: { not: viewerId } },
        select: { userId: true, communityId: true },
        take: COMMUNITY_MEMBER_ROWS_SCAN,
      }),
    ]);
    const nameById = new Map(communities.map((community) => [community.id, community.name]));
    const live = members.filter((member) => nameById.has(member.communityId));
    const firstCommunity = new Map([...live].reverse().map((member) => [member.userId, member.communityId]));
    const counts = countById(distinctPairs(live.map((member) => [member.userId, member.communityId] as const)));
    return new Map(
      [...counts].map(([userId, count]) => [userId, { count, name: nameById.get(firstCommunity.get(userId) ?? '') ?? null }]),
    );
  }

  /**
   * Le repli du nouveau venu sans aucun signal : les auteurs récents du salon
   * global, la source de l'onboarding. La récence ne sert qu'à borner la
   * lecture ; l'ordre servi vient du hachage, jamais d'elle.
   */
  private async globalRoomFallback(viewerId: string, now: Date): Promise<Map<string, SuggestionSignals>> {
    const globalConversationId = await findGlobalConversationId(this.prisma);
    if (!globalConversationId) return new Map();
    const senderIds = await recentGlobalRoomSenderIds(this.prisma, { globalConversationId, now, excludedUserId: viewerId });
    return new Map(senderIds.map((id) => [id, { ...NO_SIGNAL, fromGlobalRoom: true }]));
  }
}
