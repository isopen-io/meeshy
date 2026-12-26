import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { sendInternalError } from '../utils/response';
import { countAuthorContent, type ContentCountReader } from '../services/posts/authorContentCounts';
import { authoredMessageCounter } from '../services/messaging/authoredMessages';
import type { CacheStore } from '../services/CacheStore';
import { logError } from '../utils/logger.js';
import { getBlockRelatedUserIds } from '../utils/blocking';
import { defaultContentsSummaryReaders, readContentsSummary, type ContentsSummaryReaders } from './me/contents-summary';

const ACHIEVEMENT_THRESHOLDS = {
  polyglotte: { field: 'languagesUsed', threshold: 5, icon: 'globe', color: '#3498DB' },
  bavard: { field: 'totalMessages', threshold: 1000, icon: 'bubble.left.and.bubble.right.fill', color: '#FF6B6B' },
  connecteur: { field: 'totalConversations', threshold: 10, icon: 'person.2.fill', color: '#4ECDC4' },
  traducteur: { field: 'totalTranslations', threshold: 100, icon: 'character.book.closed.fill', color: '#9B59B6' },
  fidele: { field: 'memberDays', threshold: 30, icon: 'calendar.badge.checkmark', color: '#F8B500' },
  populaire: { field: 'friendRequestsReceived', threshold: 50, icon: 'star.fill', color: '#E91E63' },
} as const;

type AchievementKey = keyof typeof ACHIEVEMENT_THRESHOLDS;

export type Achievement = {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  isUnlocked: boolean;
  progress: number;
  threshold: number;
  current: number;
};

export type UserStats = {
  totalMessages: number;
  totalConversations: number;
  totalTranslations: number;
  friendRequestsReceived: number;
  languagesUsed: number;
  memberDays: number;
  /**
   * Compteurs de contenu du profil (phase 2 du bandeau de stats iOS —
   * `ProfilePostsStatsBand`). Pour soi et l'administration, `storiesCount`
   * compte TOUTES les stories non supprimées, expirées comprises (archive) ;
   * pour tout autre lecteur, ce qu'il peut voir, stories en ligne (#19368).
   */
  postsCount: number;
  reelsCount: number;
  storiesCount: number;
  /** #19368 — les statuts, comptés comme les trois autres pour le lecteur servi. */
  statusesCount: number;
  languages: string[];
  achievements: Achievement[];
};

/**
 * Ce qu'un SUCCÈS a besoin de savoir — et rien d'autre (#4391).
 *
 * Les six métriques numériques de `ACHIEVEMENT_THRESHOLDS`, plus l'inventaire
 * de langues dont `languagesUsed` est le cardinal. `postsCount` / `reelsCount`
 * / `storiesCount` n'en font PAS partie : aucun succès ne les lit.
 */
export type UserAchievementStats = Pick<
  UserStats,
  | 'totalMessages'
  | 'totalConversations'
  | 'totalTranslations'
  | 'friendRequestsReceived'
  | 'languagesUsed'
  | 'memberDays'
  | 'languages'
  | 'achievements'
>;

/** Les trois compteurs de CONTENU publié — la part que les succès n'utilisent pas. */
type UserContentCounts = Pick<UserStats, 'postsCount' | 'reelsCount' | 'storiesCount' | 'statusesCount'>;

/**
 * Les SIX agrégations dont dépendent les succès.
 *
 * Extraites de `computeUserStats` par #4391 : `GET /users/me/stats/achievements`
 * appelait le calcul ENTIER — neuf agrégations, dont trois `post.count` — pour
 * n'en garder qu'un champ. La projection paresseuse se fait donc à la LECTURE,
 * pas après elle : ce qui n'est pas servi n'est pas lu.
 *
 * **JAMAIS PAR RELATION, TOUJOURS PAR `senderId`** (profil lent, coque
 * Android). Un message ne connaît pas son `User` : il porte `senderId`, l'id
 * d'un `Participant`. Le filtre `sender: { userId }` que ce calcul employait,
 * Prisma le traduit sur MongoDB en un `$lookup` exécuté pour CHAQUE document
 * de la collection `Message` — trois fois ici (compte, traductions, langues),
 * en parallèle, et sur la collection la plus grosse de la base. C'est la
 * mesure déjà consignée dans `GlobalAchievements.ts` : 1 265 ms par compte
 * relationnel sur staging, 9 ms par `senderId: { in }`. Ce calcul est servi
 * par `?expand=stats` de `GET /directory/people/:handle` : la fiche d'un
 * autre (`/u/:username`) restait sur son squelette tant qu'il tournait (plus
 * de 9 s observées en production), et `/me` peignait des cartes vides.
 *
 * Les identités du compte (`Participant.id`, une par conversation rejointe,
 * index `[userId]`) se lisent donc UNE fois, et les trois agrégations filtrent
 * sur `senderId` — indexé (`@@index([senderId])`). Le résultat est le même
 * ensemble de messages : `sender: { userId }` ne retenait que les messages
 * dont le Participant porte ce `userId`, c'est-à-dire exactement ceux dont le
 * `senderId` est dans cette liste. Toutes les identités, actives ou non : un
 * message écrit avant d'avoir quitté une conversation reste un message écrit.
 *
 * Toutes comptent EN BASE. Le `groupBy` sur `originalLanguage` rend une ligne
 * par LANGUE distincte (au plus quelques dizaines), jamais une par message —
 * c'est une agrégation MongoDB, pas un rapatriement. Il reste sans borne
 * TEMPORELLE, et c'est délibéré : `languagesUsed`, `languages` et le succès
 * « Polyglotte » décrivent tout l'historique du compte ; les fenêtrer
 * changerait silencieusement une valeur servie (cf. #4391, décisions).
 */
export async function computeUserAchievementStats(
  prisma: PrismaClient,
  userId: string
): Promise<UserAchievementStats> {
  const [identites, blocked] = await Promise.all([
    prisma.participant.findMany({ where: { userId }, select: { id: true } }),
    getBlockRelatedUserIds(prisma, userId),
  ]);
  const ecritPar = { senderId: { in: identites.map((identite) => identite.id) } };

  const [
    totalMessages,
    totalConversations,
    totalTranslations,
    friendRequestsReceived,
    languagesRaw,
    user,
  ] = await Promise.all([
    prisma.message.count({
      where: { ...ecritPar, deletedAt: null },
    }),
    // Only conversations the user is CURRENTLY in. Leaving, being banned, or
    // "delete for me" soft-deactivates the Participant row (isActive: false,
    // leftAt) — it is never hard-deleted — so a bare `{ userId }` count would
    // include every conversation ever joined and inflate `totalConversations`
    // (and falsely unlock the `connecteur` achievement). Mirrors the
    // `isActive: true` membership filter used everywhere else in the codebase.
    prisma.participant.count({
      where: { userId, isActive: true },
    }),
    prisma.message.count({
      where: {
        ...ecritPar,
        deletedAt: null,
        // Json?+Mongo : seule la forme not:{equals:null} passe le moteur Prisma
        // (null brut, Prisma.JsonNull et isSet sont tous rejetés à l'exécution
        // — vérifié contre la base réelle ; même forme que admin/dashboard.ts).
        translations: { not: { equals: null } },
      },
    }),
    // #13350 — une demande d'une personne en relation de blocage ne compte
    // pas : les listes servies la retirent déjà (#13298).
    prisma.friendRequest.count({
      where: { receiverId: userId, ...(blocked.size > 0 ? { senderId: { notIn: [...blocked] } } : {}) },
    }),
    prisma.message.groupBy({
      by: ['originalLanguage'],
      where: {
        ...ecritPar,
        deletedAt: null,
      },
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { createdAt: true },
    }),
  ]);

  const languagesUsed = languagesRaw.length;
  const memberDays = user
    ? Math.floor((Date.now() - user.createdAt.getTime()) / (1000 * 60 * 60 * 24))
    : 0;

  const numericStats = {
    totalMessages,
    totalConversations,
    totalTranslations,
    friendRequestsReceived,
    languagesUsed,
    memberDays,
  };
  const languages = languagesRaw
    .map((l: { originalLanguage: string | null }) => l.originalLanguage)
    .filter((lang: string | null): lang is string => Boolean(lang));
  const achievements = computeAchievements(numericStats);

  return { ...numericStats, languages, achievements };
}

/**
 * Single source of truth for a user's aggregated statistics.
 *
 * Mirrors the iOS `UserStats` decoding shape. Used by both the authenticated
 * `/users/me/stats` endpoint, the public `/users/:id/stats` endpoint
 * (routes/users/preferences.ts) and `?expand=stats` de
 * `/directory/people/:handle` (routes/directory/person.ts).
 *
 * `GET /users/me/stats/achievements` ne l'appelle PLUS (#4391) : il n'a besoin
 * que de `computeUserAchievementStats`.
 *
 * `lecteur` (#19368) : les compteurs de CONTENU se comptent pour celui qui lit,
 * avec l'audience des listes (`countAuthorContent`). Le défaut `total` est celui
 * de `/users/me/stats` — soi garde son archive.
 */
export async function computeUserStats(
  prisma: PrismaClient,
  userId: string,
  lecteur: ContentCountReader = { kind: 'total' },
  options: { readonly cache?: CacheStore } = {}
): Promise<UserStats> {
  // Le `CacheStore` du fil (#19368) : l'audience d'un lecteur inscrit (amis,
  // contacts, co-membres, blocages, cercles) ne se recalcule pas à chaque
  // ouverture de fiche.
  const [base, contenu]: [UserAchievementStats, UserContentCounts] = await Promise.all([
    computeUserAchievementStats(prisma, userId),
    countAuthorContent(prisma, userId, lecteur, new Date(), options.cache),
  ]);

  return { ...base, ...contenu };
}

/**
 * Les quatre compteurs INTIMES d'un profil (#4161).
 *
 * `postsCount`, `reelsCount`, `storiesCount`, `memberDays`, `languagesUsed`,
 * `languages` et les `achievements` décrivent une AUDIENCE — ce que la personne
 * publie, et qui est déjà visible. Ces quatre-là décrivent son USAGE INTIME du
 * produit : combien elle écrit, dans combien de fils elle est présente, combien
 * de demandes d'amis elle reçoit.
 */
export const COMPTEURS_PRIVES = [
  'totalMessages',
  'totalConversations',
  'totalTranslations',
  'friendRequestsReceived',
] as const satisfies ReadonlyArray<keyof UserStats>;

/**
 * « En chiffres » (#19371) : la part des compteurs intimes qu'un Proche reçoit,
 * sous la préférence du sujet (`profileFiguresOpen`). Les deux autres restent à
 * soi et à l'administration.
 */
export const COMPTEURS_DES_CHIFFRES = [
  'totalMessages',
  'totalTranslations',
] as const satisfies ReadonlyArray<(typeof COMPTEURS_PRIVES)[number]>;

export type StatsAudience = {
  /** Le lecteur est le sujet des statistiques. */
  readonly estSoi: boolean;
  /** Le lecteur a `canViewUsers` — ADMIN, BIGBOSS. */
  readonly estAdministration: boolean;
  /** #19371 — la loi ouvre « En chiffres » à ce lecteur. Absent = fermé. */
  readonly chiffres?: boolean;
};

/**
 * Ce qu'un lecteur DONNÉ a le droit de lire d'un jeu de statistiques.
 *
 * SITE UNIQUE de la loi, parce que le calcul et l'autorisation doivent voyager
 * ensemble : `?expand=stats` et `GET /users/:userId/stats` servent le même
 * objet, et deux applications séparées de « qui voit quoi » divergeraient à la
 * première évolution — c'est exactement ce qui est arrivé au CALCUL, dont deux
 * exemplaires cohabitaient (l'un ici, l'autre recopié dans `preferences.ts`)
 * sous un doc-comment affirmant qu'il n'y en avait qu'un.
 *
 * Fail-CLOSED : un lecteur qui n'est ni le sujet ni l'administration reçoit la
 * part publique. C'est le défaut, pas une branche.
 */
export function servedUserStats(stats: UserStats, audience: StatsAudience): Partial<UserStats> {
  if (audience.estSoi || audience.estAdministration) return stats;
  const ouverts: ReadonlySet<string> = new Set(audience.chiffres === true ? COMPTEURS_DES_CHIFFRES : []);
  const fermes: ReadonlySet<string> = new Set(COMPTEURS_PRIVES.filter((cle) => !ouverts.has(cle)));
  const publics: Record<string, unknown> = { ...stats };
  for (const cle of fermes) delete publics[cle];
  // #19371 — À CÔTÉ du champ gardé : le `current` d'un succès est le compte
  // EXACT de sa métrique. Un succès dont la métrique est fermée ne part pas.
  publics.achievements = stats.achievements.filter((succes) => !fermes.has(metriqueDuSucces(succes.id)));
  return publics as Partial<UserStats>;
}

const metriqueDuSucces = (id: string): string =>
  Object.prototype.hasOwnProperty.call(ACHIEVEMENT_THRESHOLDS, id)
    ? ACHIEVEMENT_THRESHOLDS[id as AchievementKey].field
    : '';

/**
 * « Mes contenus » dans MES statistiques (#19398, #19470) : les trois comptes
 * sous les clés que l'iOS lit déjà (`UserStats.starredMessagesCount`,
 * `bookmarksCount`, `packsCount`). Lus par les MÊMES lecteurs que
 * `GET /users/me/contents/summary`, et seulement ici : `computeUserStats` sert
 * aussi la fiche d'autrui (`/users/:userId/stats`, `?expand=stats`), qui ne
 * les reçoit jamais.
 *
 * Une lecture qui échoue ne casse pas les statistiques et n'invente aucun
 * zéro : les trois clés sont absentes, et la rangée garde son chevron.
 */
export type MeContentsCounts = {
  readonly starredMessagesCount?: number;
  readonly bookmarksCount?: number;
  readonly packsCount?: number;
};

async function readMeContentsCounts(
  fastify: FastifyInstance,
  readers: () => ContentsSummaryReaders,
  userId: string
): Promise<MeContentsCounts> {
  try {
    const summary = await readContentsSummary(readers(), userId);
    return {
      starredMessagesCount: summary.starredMessages,
      bookmarksCount: summary.bookmarkedPosts,
      packsCount: summary.ownedPacks,
    };
  } catch (error) {
    logError(fastify.log, 'Error reading my contents counts', error);
    return {};
  }
}

export type UserStatsRoutesOptions = {
  readonly contents?: ContentsSummaryReaders;
};

export async function userStatsRoutes(fastify: FastifyInstance, options: UserStatsRoutesOptions = {}) {
  // Construits à la première lecture, jamais à l'enregistrement : la route ne
  // paie le magasin de cache et les vitrines que si quelqu'un la lit.
  let contents = options.contents;
  const contentsReaders = (): ContentsSummaryReaders => (contents ??= defaultContentsSummaryReaders(fastify));

  fastify.get(
    '/users/me/stats',
    {
      onRequest: [fastify.authenticate],
      schema: {
        description: 'Get user statistics summary',
        tags: ['user-stats'],
        summary: 'User stats overview',
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: { type: 'object', additionalProperties: true },
            },
          },
          401: errorResponseSchema,
          500: errorResponseSchema,
        },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const userId = request.user!.userId;
        const [stats, counts] = await Promise.all([
          computeUserStats(fastify.prisma, userId),
          readMeContentsCounts(fastify, contentsReaders, userId),
        ]);
        return { success: true, data: { ...stats, ...counts } };
      } catch (error) {
        logError(fastify.log, 'Error fetching user stats', error);
        return sendInternalError(reply, 'Failed to fetch user stats');
      }
    }
  );

  // NOTE: `GET /users/:id/stats` (stats for any user by id/username) is owned by
  // `getUserStats` in routes/users/preferences.ts (registered as
  // `/users/:userId/stats`). A second registration here collided with it
  // (find-my-way treats `/users/:id/stats` and `/users/:userId/stats` as the
  // same route) → FST_ERR_DUPLICATED_ROUTE at boot, so the gateway failed to
  // start and prod silently kept the old image. This file only owns the
  // `/users/me/stats*` family.

  fastify.get(
    '/users/me/stats/timeline',
    {
      onRequest: [fastify.authenticate],
      schema: {
        description: 'Get daily message activity timeline for charts',
        tags: ['user-stats'],
        summary: 'User activity timeline',
        querystring: {
          type: 'object',
          properties: {
            days: { type: 'number', default: 30, minimum: 7, maximum: 90 },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: { type: 'array' },
            },
          },
          401: errorResponseSchema,
          500: errorResponseSchema,
        },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const userId = request.user!.userId;
        /* istanbul ignore next -- AJV useDefaults:true always injects the default; destructuring fallback is unreachable */
        const { days = 30 } = request.query as { days?: number };

        // Un COUNT par tranche, en parallèle — jamais une ligne par message
        // (#4391). Ce handler ramenait `select: { createdAt: true }` SANS
        // `take` : une ligne pour CHAQUE message des 90 derniers jours, pour
        // n'en faire qu'un histogramme de 90 entiers. Le patron est celui de
        // `admin/analytics.ts` (`/hourly-activity`, `/volume-timeline`), qui a
        // fait le même remplacement : le comptage vit en base, la réponse ne
        // porte plus que ses tranches.
        //
        // Les CLÉS sont calculées exactement comme avant (`new Date()` reculé
        // de `i` jours, puis `toISOString().slice(0, 10)`), et chaque tranche
        // est bornée au JOUR UTC que sa clé dénote — c'est-à-dire précisément
        // l'ensemble que la boucle JS retenait pour cette clé. Aucune valeur
        // servie ne bouge, sous n'importe quel fuseau.
        const countAuthored = await authoredMessageCounter(fastify.prisma, userId);
        const timeline = await Promise.all(
          Array.from({ length: days }, (_, index) => {
            const jour = new Date();
            jour.setDate(jour.getDate() - (days - 1 - index));
            const date = jour.toISOString().slice(0, 10);
            const debut = new Date(`${date}T00:00:00.000Z`);
            const fin = new Date(debut.getTime() + 24 * 60 * 60 * 1000);

            return countAuthored({ deletedAt: null, createdAt: { gte: debut, lt: fin } }).then((messages) => ({ date, messages }));
          })
        );

        return { success: true, data: timeline };
      } catch (error) {
        logError(fastify.log, 'Error fetching user timeline', error);
        return sendInternalError(reply, 'Failed to fetch user timeline');
      }
    }
  );

  fastify.get(
    '/users/me/stats/achievements',
    {
      onRequest: [fastify.authenticate],
      schema: {
        description: 'Get user achievement badges',
        tags: ['user-stats'],
        summary: 'User achievements',
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: { type: 'array' },
            },
          },
          401: errorResponseSchema,
          500: errorResponseSchema,
        },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const userId = request.user!.userId;
        // `computeUserAchievementStats`, pas `computeUserStats` (#4391) : la
        // route ne garde qu'un champ, elle ne paie donc plus les trois
        // `post.count` de `postsCount` / `reelsCount` / `storiesCount`.
        const { achievements } = await computeUserAchievementStats(fastify.prisma, userId);
        return { success: true, data: achievements };
      } catch (error) {
        logError(fastify.log, 'Error fetching achievements', error);
        return sendInternalError(reply, 'Failed to fetch achievements');
      }
    }
  );
}

function computeAchievements(
  stats: Record<string, number>
): Achievement[] {
  const labels: Record<AchievementKey, { name: string; description: string }> = {
    polyglotte: { name: 'Polyglotte', description: 'Utiliser 5+ langues' },
    bavard: { name: 'Bavard', description: 'Envoyer 1000+ messages' },
    connecteur: { name: 'Connecteur', description: 'Rejoindre 10+ conversations' },
    traducteur: { name: 'Traducteur', description: 'Traduire 100+ messages' },
    fidele: { name: 'Fidele', description: 'Membre pendant 30+ jours' },
    populaire: { name: 'Populaire', description: 'Recevoir 50+ demandes d\'amis' },
  };

  return (Object.entries(ACHIEVEMENT_THRESHOLDS) as [AchievementKey, typeof ACHIEVEMENT_THRESHOLDS[AchievementKey]][]).map(
    ([key, config]) => {
      /* istanbul ignore next -- ACHIEVEMENT_THRESHOLDS.field always matches numericStats keys; ?? 0 is unreachable */
      const current = stats[config.field] ?? 0;
      const progress = Math.min(current / config.threshold, 1);
      return {
        id: key,
        name: labels[key].name,
        description: labels[key].description,
        icon: config.icon,
        color: config.color,
        isUnlocked: current >= config.threshold,
        progress,
        threshold: config.threshold,
        current,
      };
    }
  );
}
