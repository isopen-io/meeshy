/**
 * L'ENTOURAGE PRÉVENU d'une action — qui, autour de son propriétaire, reçoit le
 * relais (#13929, cercles de proximité). Partagé par les éventails existants
 * (`friend-content`, `story-comment`) : ce n'est pas un service, c'est la lecture
 * commune qu'ils faisaient chacun par leur propre `friendRequest.findMany`.
 *
 * 1. le cran choisi par le PROPRIÉTAIRE pour cette action (`notification.<clé>`,
 *    `CIRCLE_NOTIFY_KEYS`), absent ⇒ le défaut de sa famille, invalide ou base
 *    illisible ⇒ personne ;
 * 2. l'énumération NOMMÉE, bornée à `FANOUT_ROW_CAP` : les liens d'au moins ce cran
 *    (`comptesAuMoins`, du plus proche au plus lointain), et, aux crans Communauté et
 *    Public, les co-membres d'une communauté lus par une requête bornée. Public
 *    n'envoie jamais à tout Meeshy : faute de modèle d'abonnés, il nomme les mêmes
 *    personnes que Communauté (ADR du lot) ;
 * 3. le verdict de LA loi (`resolveRelationAccess`, `ownerAudience`) : le niveau
 *    effectif borne toujours le réglage, et le blocage, dans un sens ou dans
 *    l'autre, coupe tout. Une lecture de blocage qui échoue n'envoie rien ;
 * 4. les seuls comptes VIVANTS (#14234), propriétaire compris : un compte
 *    supprimé ou désactivé n'est prévenu de rien et n'a pas d'entourage.
 *
 * Ce que l'entourage ne dit PAS : qui a le droit de VOIR le contenu. C'est
 * l'admission de la publication (`filterPostConsumers`), que l'éventail applique
 * ensuite ; les préférences par type du destinataire restent celles de
 * `createNotification`.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { resolveRelationAccess } from '@meeshy/shared/utils/relation-access';
import {
  CIRCLE_NOTIFY_DEFAULTS,
  CIRCLE_NOTIFY_KEY_FEATURE,
  isRelationAudienceChoice,
  type CircleNotifyKey,
  type RelationAudienceChoice,
} from '@meeshy/shared/utils/relation-levels';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import { notificationLogger } from '../../../utils/logger-enhanced';
import { getBlockedUserIdsAmong } from '../../../utils/blocking';
import { unsetOrNull } from '../../../utils/prisma-unset';
import { comptesAuMoins, niveauxParmi } from '../../friendship';
import { getCommunityCoMemberIdsBounded } from '../../posts/communityVisibility';
import { linkedAmong, type ChosenLinkDb } from '../../posts/chosenRecipientLinks';
import { peopleOf, type PairPerson } from '../../relations/pairAccess';
import { teamPeerCandidates } from '../../relations/teamPeers';
import { FANOUT_ROW_CAP } from './row-cap';

export type EntourageDb = Pick<PrismaClient, 'friendRequest' | 'userRelation' | 'communityMember' | 'user' | 'userPreferences' | 'relationFeatureSetting'>;

export type Entourage = { readonly ids: string[]; readonly truncated: boolean };

const NOBODY: Entourage = { ids: [], truncated: false };

const NO_PEOPLE: ReadonlyMap<string, PairPerson> = new Map();

/**
 * La fenêtre de LECTURE de l'entourage (#14252) : deux fois la borne de diffusion.
 * La vivacité filtre AVANT la troncature, de sorte que des liens supprimés ou
 * désactivés plus récents ne prennent pas la place d'un lien vivant ; la lecture
 * reste bornée (une lecture des liens, une des comptes vivants).
 */
const LIVING_READ_WINDOW = 2 * FANOUT_ROW_CAP;

const widensToCommunity = (choice: RelationAudienceChoice): boolean => choice === 'COMMUNITY' || choice === 'PUBLIC';

/**
 * Le plancher d'un lecteur qui SUIT un auteur (#19434) : suivre passe le cran de l'auteur, « Personne »
 * compris, mais jamais la loi — il faut un lien d'au moins Connaissance, sans blocage, et la
 * publication doit lui être visible (l'admission de l'éventail s'applique ensuite).
 */
const FOLLOWER_FLOOR: RelationAudienceChoice = 'ACQUAINTANCE';

/** Seule la famille A (mes publications) a des exceptions par personne : B et C gardent leur réglage. */
const takesNewsExceptions = (key: CircleNotifyKey): boolean => key.startsWith('circlePublication');

/**
 * Les SUIVEURS de `ownerId` (`RelationFeatureSetting.newsNotify = true`, leur ligne : `ownerId` = le
 * lecteur, `otherId` = l'auteur), bornés. Une lecture illisible ne prive que du « suivre » : le cran de
 * l'auteur s'applique tel quel, journalisé.
 */
async function readFollowers(prisma: Pick<PrismaClient, 'relationFeatureSetting'>, ownerId: string): Promise<readonly string[]> {
  try {
    const rows = await prisma.relationFeatureSetting.findMany({
      where: { otherId: ownerId, newsNotify: true },
      select: { ownerId: true },
      take: LIVING_READ_WINDOW,
    });
    return rows.map((row) => row.ownerId);
  } catch (error) {
    notificationLogger.error('Suiveurs illisibles : le cran de l’auteur s’applique seul', { ownerId, error });
    return [];
  }
}

/**
 * Ceux qui, parmi les candidats, ont TU l'auteur (`newsNotify = false`). Lus sur les candidats eux-mêmes,
 * donc sans borne qui en oublierait un ; une lecture illisible JETTE (l'entourage n'envoie alors rien) :
 * un « ne plus me prévenir » ne se perd pas sur une panne.
 */
async function mutedAmong(prisma: Pick<PrismaClient, 'relationFeatureSetting'>, ownerId: string, candidates: readonly string[]): Promise<ReadonlySet<string>> {
  if (candidates.length === 0) return new Set();
  const rows = await prisma.relationFeatureSetting.findMany({
    where: { otherId: ownerId, newsNotify: false, ownerId: { in: [...candidates] } },
    select: { ownerId: true },
  });
  return new Set(rows.map((row) => row.ownerId));
}

/**
 * Les comptes VIVANTS parmi `ids`, en UNE lecture bornée par l'appelant (#14234).
 * Vivant = ce que le schéma déclare : `isActive` vrai et `deletedAt` absent ou
 * nul. Un compte jamais supprimé n'a PAS de clé `deletedAt` : `{ deletedAt: null }`
 * seul l'écarterait (leçon 318), d'où `unsetOrNull`.
 */
export async function livingAmong(prisma: Pick<PrismaClient, 'user'>, ids: readonly string[]): Promise<Set<string>> {
  const rows = await prisma.user.findMany({
    where: { id: { in: [...new Set(ids)] }, isActive: true, ...unsetOrNull('deletedAt') },
    select: { id: true },
  });
  return new Set(rows.map((row) => row.id));
}

/**
 * Le cran du propriétaire pour `key` : clé ABSENTE ⇒ défaut de sa famille ;
 * valeur présente mais hors des sept crans, ou base illisible ⇒ `NOBODY` (fermé) —
 * un `NOBODY` réécrit de travers ne doit jamais rouvrir au défaut.
 */
export async function readCircleSetting(
  prisma: Pick<PrismaClient, 'userPreferences'>,
  ownerId: string,
  key: CircleNotifyKey
): Promise<RelationAudienceChoice> {
  try {
    const row = await prisma.userPreferences.findUnique({ where: { userId: ownerId }, select: { notification: true } });
    const stored = (row?.notification as Record<string, unknown> | null | undefined)?.[key];
    if (stored === undefined || stored === null) return CIRCLE_NOTIFY_DEFAULTS[key];
    return isRelationAudienceChoice(stored) ? stored : 'NOBODY';
  } catch (error) {
    notificationLogger.error('Réglage d’entourage illisible : relais fermé', { ownerId, key, error });
    return 'NOBODY';
  }
}

/**
 * Les personnes NOMMÉES par `ownerId` — choisies d'un post `ONLY` (#14105) ou
 * mentionnées (#14168) — qu'on a le droit de PRÉVENIR : celles qui lui sont LIÉES
 * (Connaissance et plus, ou conversation directe où elles ont écrit —
 * `linkedAmong`), plus celles que l'action prévient déjà par ailleurs
 * (`alreadyAddressedUserIds` : l'auteur du post commenté, celui du commentaire
 * parent), jamais un inconnu. Blocage dans un sens ou dans l'autre, compte
 * supprimé ou inactif et exclusions de l'appelant écartent toujours. Bornées à
 * `FANOUT_ROW_CAP` ; une lecture qui échoue n'envoie rien.
 */
export async function resolveLinkedAudience(
  prisma: Pick<PrismaClient, 'user'> & ChosenLinkDb,
  params: {
    readonly ownerId: string;
    readonly candidateUserIds: readonly string[];
    readonly excludeUserIds?: readonly string[];
    readonly alreadyAddressedUserIds?: readonly string[];
  }
): Promise<string[]> {
  const excluded = new Set([params.ownerId, ...(params.excludeUserIds ?? [])]);
  const candidates = [...new Set(params.candidateUserIds)].filter((id) => !excluded.has(id)).slice(0, FANOUT_ROW_CAP);
  if (candidates.length === 0) return [];
  const addressed = new Set(params.alreadyAddressedUserIds ?? []);
  try {
    const [blocked, alive, linked] = await Promise.all([
      getBlockedUserIdsAmong(prisma, params.ownerId, candidates),
      livingAmong(prisma, [params.ownerId, ...candidates]),
      linkedAmong(prisma, params.ownerId, candidates.filter((id) => !addressed.has(id))),
    ]);
    if (linked === null || !alive.has(params.ownerId)) return [];
    return candidates.filter((id) => alive.has(id) && (addressed.has(id) || linked.has(id)) && !blocked.has(id));
  } catch (error) {
    notificationLogger.error('Destinataires nommés abandonnés : lecture illisible', { ownerId: params.ownerId, error });
    return [];
  }
}

/**
 * Ceux qu'une mention de `mentionerId` PRÉVIENT réellement (#14168) : ses liens,
 * plus ceux que son action prévient déjà. Seuls ceux-là sortent des seaux moins
 * prioritaires d'un éventail (`friend_new_*`, `story_thread_reply`,
 * `friend_story_comment`) : un nommé sans lien, que la mention ne prévient pas,
 * y reste.
 */
export async function mentionReceivers(
  prisma: Pick<PrismaClient, 'user'> & ChosenLinkDb,
  params: {
    readonly mentionerId: string;
    readonly mentionedUserIds: readonly string[];
    readonly alreadyAddressedUserIds?: readonly string[];
  }
): Promise<string[]> {
  return resolveLinkedAudience(prisma, {
    ownerId: params.mentionerId,
    candidateUserIds: params.mentionedUserIds,
    alreadyAddressedUserIds: params.alreadyAddressedUserIds,
  });
}

/** Les choisis d'un post `ONLY` prévenus de sa publication (#14080, #14105) : les seuls LIÉS. */
export async function resolveChosenAudience(
  prisma: Pick<PrismaClient, 'user'> & ChosenLinkDb,
  params: { readonly ownerId: string; readonly chosenUserIds: readonly string[]; readonly excludeUserIds?: readonly string[] }
): Promise<string[]> {
  return resolveLinkedAudience(prisma, {
    ownerId: params.ownerId,
    candidateUserIds: params.chosenUserIds,
    excludeUserIds: params.excludeUserIds,
  });
}

type EntourageParams = {
  readonly ownerId: string;
  readonly key: CircleNotifyKey;
  readonly excludeUserIds?: readonly string[];
  /** Comptes qui doivent AUSSI être vivants pour qu'il y ait un entourage (l'acteur d'un relais B seul, #14234). */
  readonly mustBeAlive?: readonly string[];
};

/** L'entourage prévenu ; une lecture qui échoue (réglage, liens, niveaux, blocage) n'envoie RIEN. */
export async function resolveEntourage(prisma: EntourageDb, params: EntourageParams): Promise<Entourage> {
  try {
    return await readEntourage(prisma, params);
  } catch (error) {
    notificationLogger.error('Entourage abandonné : lecture illisible', { ownerId: params.ownerId, key: params.key, error });
    return NOBODY;
  }
}

async function readEntourage(prisma: EntourageDb, params: EntourageParams): Promise<Entourage> {
  const { ownerId, key } = params;
  const mustBeAlive = params.mustBeAlive ?? [];
  const exceptional = takesNewsExceptions(key);
  const [setting, followerIds] = await Promise.all([
    readCircleSetting(prisma, ownerId, key),
    exceptional ? readFollowers(prisma, ownerId) : Promise.resolve<readonly string[]>([]),
  ]);
  const closed = setting === 'NOBODY';
  if (closed && followerIds.length === 0) return NOBODY;

  const plancher: RelationLevel = setting === 'NOBODY' || widensToCommunity(setting) ? 'ACQUAINTANCE' : setting;
  const [comptes, coMembers, colleagues] = closed
    ? [[], [], []]
    : await Promise.all([
        comptesAuMoins(prisma, ownerId, plancher, { limit: LIVING_READ_WINDOW + 1 }),
        widensToCommunity(setting) ? getCommunityCoMemberIdsBounded(prisma, ownerId, LIVING_READ_WINDOW + 1) : Promise.resolve([]),
        teamPeerCandidates(prisma, ownerId),
      ]);

  const excluded = new Set([ownerId, ...(params.excludeUserIds ?? [])]);
  const followers = new Set(followerIds);
  const known = new Map(comptes.map((c) => [c.id, c.niveau]));
  // Les suiveurs viennent APRÈS l'entourage : une foule de lignes « suivre » ne doit jamais évincer un Sang de la borne.
  const read = [...new Set([...comptes.map((c) => c.id), ...coMembers, ...colleagues, ...followerIds])].filter((id) => !excluded.has(id));
  const ordered = read.slice(0, LIVING_READ_WINDOW);
  const alive = await livingAmong(prisma, [ownerId, ...mustBeAlive, ...ordered]);
  if (![ownerId, ...mustBeAlive].every((id) => alive.has(id))) return NOBODY;

  const living = ordered.filter((id) => alive.has(id));
  const truncated =
    comptes.length > LIVING_READ_WINDOW || coMembers.length > LIVING_READ_WINDOW || read.length > LIVING_READ_WINDOW || living.length > FANOUT_ROW_CAP;
  const candidates = living.slice(0, FANOUT_ROW_CAP);
  if (truncated) notificationLogger.warn('Entourage tronqué à la borne', { ownerId, key, cap: FANOUT_ROW_CAP });
  if (candidates.length === 0) return { ids: [], truncated };

  const coMemberSet = new Set(coMembers);
  const unknownLevels = candidates.filter((id) => !known.has(id));
  const [levels, blocked, people, muted] = await Promise.all([
    unknownLevels.length === 0 ? Promise.resolve(known) : niveauxParmi(prisma, ownerId, unknownLevels),
    getBlockedUserIdsAmong(prisma, ownerId, candidates),
    colleagues.length === 0 && followers.size === 0 ? Promise.resolve(NO_PEOPLE) : peopleOf(prisma, [ownerId, ...candidates], new Date()),
    exceptional ? mutedAmong(prisma, ownerId, candidates) : Promise.resolve<ReadonlySet<string>>(new Set()),
  ]);

  const levelOf = (id: string): RelationLevel => known.get(id) ?? levels.get(id) ?? 'PUBLIC';
  const feature = CIRCLE_NOTIFY_KEY_FEATURE[key];
  // Le niveau lu est déjà le MINIMUM des deux accords : le passer des deux côtés le rend tel quel.
  // Le rôle et l'âge déclaré ne sont lus que pour un propriétaire de l'ÉQUIPE (#16623) — seul lui a des
  // collègues à qui la loi ouvre l'entourage sans lien — ou quand un lecteur le SUIT (#19434) : un auteur
  // mineur déclaré garde alors son cran (`followerOpens`).
  const ageOf = (id: string) => people.get(id)?.age ?? 'unknown';
  const roleOf = (id: string) => people.get(id)?.role ?? null;
  // #19434 — « suivre » ne passe pas le cran d'un auteur MINEUR déclaré : son « Personne » ou son « Sang » tient.
  const followerOpens = (id: string): boolean => followers.has(id) && ageOf(ownerId) !== 'minor';
  const ids = candidates.filter(
    (id) =>
      !muted.has(id) &&
      resolveRelationAccess({
        viewerId: id,
        targetId: ownerId,
        grantedByViewer: levelOf(id),
        grantedByTarget: levelOf(id),
        sharesCommunity: coMemberSet.has(id),
        blockedEitherWay: blocked.has(id),
        // Âge et rôle ne sont lus que pour un propriétaire de l'équipe ; sinon `unknown` / aucun,
        // et la loi ne juge que le lien (la Connaissance AUTOMATIQUE n'est pas une feature d'entourage).
        viewerMinor: ageOf(id),
        targetMinor: ageOf(ownerId),
        viewerRole: roleOf(id),
        targetRole: roleOf(ownerId),
        feature,
        // #19434 — un suiveur est jugé au plancher Connaissance ; tout autre, au cran de l'auteur.
        ownerAudience: followerOpens(id) ? FOLLOWER_FLOOR : setting,
      }).allowed
  );
  return { ids, truncated };
}

/** L'intersection B ∩ C, dans l'ordre de l'entourage de l'auteur ; « Personne » chez l'un ⇒ personne. */
export async function thirdPartyEntourage(
  prisma: PrismaClient,
  params: { readonly authorId: string; readonly actorId: string; readonly onMyContent: CircleNotifyKey; readonly elsewhere: CircleNotifyKey }
): Promise<Entourage> {
  const [ofAuthor, ofActor] = await Promise.all([
    resolveEntourage(prisma, { ownerId: params.authorId, key: params.onMyContent, excludeUserIds: [params.actorId] }),
    resolveEntourage(prisma, { ownerId: params.actorId, key: params.elsewhere, excludeUserIds: [params.authorId] }),
  ]);
  const actorSide = new Set(ofActor.ids);
  return { ids: ofAuthor.ids.filter((id) => actorSide.has(id)), truncated: ofAuthor.truncated || ofActor.truncated };
}
