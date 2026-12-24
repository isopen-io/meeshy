import { isWithinMessageLifetime } from '@meeshy/shared/utils/message-lifetime';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  hasPerReaderEphemeralDeadline,
  inheritedEphemeralExpiresAt,
  isInheritedEphemeralServable,
  servedEphemeralExpiresAt,
} from '@meeshy/shared/utils/ephemeral-countdown';
import {
  isEphemeralServableToReader,
  loadEphemeralReaderDeadlines,
  type EphemeralReaderResolution,
} from '../../routes/conversations/ephemeralReaderDeadlines';
import { isLapsedForReader, withholdRawContent } from '../../routes/conversations/ephemeralTombstone';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { accountParticipantIds } from '../calls/liveCallParticipations';
import { unsetOrNull } from '../../utils/prisma-unset';
import { lifetimeDeadlineView, NO_DEADLINE_READ, type DeadlineView, type LifetimeDeadlineDb } from './lifetimeDeadlineView';

const logger = enhancedLogger.child({ module: 'quoteCascade' });

/**
 * #8630 — LA DESTRUCTION D'UN MESSAGE CITÉ ENTRAÎNE SES RÉPONSES.
 *
 * Décision porteur 2026-09-29 : « une flamme-œil pas encore lue est lisible
 * dans une citation si elle existe, mais lorsqu'elle se détruit, elle entraîne
 * la destruction du message qui l'a cité ». La contagion #8557 rend déjà une
 * réponse NEUVE éphémère du même mode ; ce module couvre les réponses qui
 * existaient avant elle et celles dont la propre échéance est plus tardive.
 *
 * ─── UNE LOI, TROIS USAGES ──────────────────────────────────────────────────
 *
 * | usage | fonction | qui l'appelle |
 * |---|---|---|
 * | servir une page à UN lecteur | {@link loadInheritedEphemeralDeadlines} | liste, fil, lien, recherche, aperçu de liste |
 * | annoncer une mort à UN lecteur | {@link loadQuoteDescendants} | `EphemeralRecipientExpiryService` (`message:expired`) |
 * | détruire pour TOUS | {@link loadQuoteDescendants} | `ExpiredMessagesCleanupService` |
 * | diffuser une réponse | {@link readQuoteCascadeAudience} | `message:new`, `message:edited`, mention, traduction, bannière |
 * | rejouer une file à UN lecteur | {@link readRepliesDeadForReader} | retour en ligne (`drainAuthorization`) |
 *
 * L'échéance servie d'une réponse à `u` est la plus PROCHE de la sienne et de
 * celle de chaque ancêtre cité (`inheritedEphemeralExpiresAt`) : chaque maillon
 * garde sa loi (`servedEphemeralExpiresAt`), donc l'expéditeur d'une
 * flamme-œil, à qui rien n'est servi, garde la réponse jusqu'à la destruction
 * globale — où le balayage l'emporte avec l'original.
 *
 * ─── BORNES ─────────────────────────────────────────────────────────────────
 *
 * La remontée suit `replyToId` sur {@link MAX_QUOTE_DEPTH} maillons au plus,
 * une requête par maillon, par `_id` ; une page sans citation ne coûte rien.
 * La descente est bornée à {@link MAX_CASCADE_DESCENDANTS} lignes (#4165).
 * Une lecture qui échoue sert comme avant ce lot — la loi du lecteur dont le
 * décompte n'a pas démarré — et le dit au journal.
 */

export const MAX_QUOTE_DEPTH = 8;
export const MAX_CASCADE_DESCENDANTS = 500;

export type QuoteCascadePrisma = Pick<PrismaClient, 'message' | 'messageStatusEntry'>;

export type QuotingRow = { readonly id: string; readonly replyToId?: string | null };

type AncestorRow = {
  readonly id: string;
  readonly replyToId: string | null;
  readonly senderId: string | null;
  readonly ephemeralDuration: number | null;
  readonly effectFlags: number | null;
  readonly expiresAt: Date | null;
  readonly createdAt?: Date | null;
};

const ANCESTOR_SELECT = {
  id: true,
  replyToId: true,
  senderId: true,
  ephemeralDuration: true,
  effectFlags: true,
  expiresAt: true,
  createdAt: true,
} as const;

const distinct = (ids: ReadonlyArray<string | null | undefined>): string[] =>
  [...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0))];

/** Les messages cités à partir de `startIds` (eux compris), maillon par maillon. */
async function loadAncestry(
  prisma: Pick<PrismaClient, 'message'>,
  startIds: readonly string[],
  maxDepth: number = MAX_QUOTE_DEPTH,
): Promise<ReadonlyMap<string, AncestorRow>> {
  const nodes = new Map<string, AncestorRow>();
  let frontier = distinct(startIds);
  for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
    const found = (await prisma.message.findMany({
      where: { id: { in: frontier } },
      select: ANCESTOR_SELECT,
      take: frontier.length,
    })) as AncestorRow[];
    for (const row of found) nodes.set(row.id, row);
    frontier = distinct(found.map((row) => row.replyToId)).filter((id) => !nodes.has(id));
  }
  return nodes;
}

/** L'auteur (participant) de chacun de ces messages cités, sans remonter leur chaîne. */
export async function loadQuotedAuthors(prisma: Pick<PrismaClient, 'message'>, ids: readonly string[]): Promise<ReadonlyMap<string, string | null>> {
  return new Map([...(await loadAncestry(prisma, ids, 1))].map(([id, { senderId }]) => [id, senderId]));
}

/** La chaîne citée à partir de `startId`, dans l'ordre, sans boucle. */
const chainFrom = (startId: string | null | undefined, nodes: ReadonlyMap<string, AncestorRow>): AncestorRow[] => {
  const chain: AncestorRow[] = [];
  const seen = new Set<string>();
  let cursor = startId ?? null;
  while (cursor && !seen.has(cursor) && chain.length < MAX_QUOTE_DEPTH) {
    seen.add(cursor);
    const node = nodes.get(cursor);
    if (!node) break;
    chain.push(node);
    cursor = node.replyToId;
  }
  return chain;
};

/**
 * L'échéance HÉRITÉE par chaque réponse de la page, pour CE lecteur : la plus
 * proche des échéances servies à ce lecteur sur sa chaîne de citations. Une
 * réponse absente de la carte n'hérite de rien.
 */
export async function loadInheritedEphemeralDeadlines(
  prisma: QuoteCascadePrisma,
  rows: readonly QuotingRow[],
  readerParticipantId: string | undefined,
): Promise<ReadonlyMap<string, Date>> {
  const quoting = rows.filter((row) => Boolean(row.replyToId));
  if (quoting.length === 0) return new Map();

  try {
    const nodes = await loadAncestry(prisma, quoting.map((row) => row.replyToId as string));
    const ephemeral = [...nodes.values()].filter((node) => hasPerReaderEphemeralDeadline(node));
    if (ephemeral.length === 0) return new Map();

    const resolutions = await loadEphemeralReaderDeadlines(prisma, ephemeral, readerParticipantId);
    const servedTo = new Map(
      ephemeral.map((node) => {
        const resolution = resolutions.get(node.id);
        return [
          node.id,
          servedEphemeralExpiresAt({
            ephemeralDuration: node.ephemeralDuration,
            effectFlags: node.effectFlags,
            rawExpiresAt: node.expiresAt,
            isSender: resolution?.isSender ?? false,
            readerDeadline: resolution?.readerDeadline ?? null,
            latestRecipientDeadline: resolution?.latestRecipientDeadline ?? null,
          }),
        ] as const;
      }),
    );

    const inherited = new Map<string, Date>();
    for (const row of quoting) {
      const deadline = inheritedEphemeralExpiresAt(chainFrom(row.replyToId, nodes).map((node) => servedTo.get(node.id)));
      if (deadline) inherited.set(row.id, deadline);
    }
    return inherited;
  } catch (err) {
    logger.warn('quote cascade ancestry failed — replies served without inherited deadline', { err });
    return new Map();
  }
}

/** La réponse est-elle encore servable à ce lecteur, au regard de ce qu'elle cite ? */
export function isServableThroughQuotes(inherited: ReadonlyMap<string, Date>, messageId: string, now: Date): boolean {
  return isInheritedEphemeralServable({ inheritedExpiresAt: inherited.get(messageId) ?? null, now });
}

const asDate = (value: unknown): Date | null => {
  if (value instanceof Date) return value;
  if (typeof value !== 'string') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/**
 * L'`expiresAt` servi à la réponse devient la plus proche de la sienne et de
 * celle qu'elle hérite : les clients la retirent à cette échéance, comme ils
 * retirent déjà un éphémère échu. N'allonge jamais une vie.
 */
export function withInheritedExpiry<T extends { readonly id: string; readonly expiresAt?: unknown }>(
  served: T,
  inherited: ReadonlyMap<string, Date>,
): T {
  const heir = inherited.get(served.id);
  if (!heir) return served;
  return { ...served, expiresAt: inheritedEphemeralExpiresAt([asDate(served.expiresAt), heir]) };
}

type ReaderPageRow = QuotingRow & {
  /** #26334 — REQUIS : le second verrou de toute page, donc chaque `select` doit la lire. */
  readonly lifetimeEndsAt: Date | null;
  readonly lifetimeSeconds?: number | null;
  readonly lifetimeStartedAt?: Date | null;
  readonly senderId?: string | null;
  readonly ephemeralDuration?: number | null;
  readonly effectFlags?: number | null;
  readonly expiresAt?: Date | null;
};

export type ReaderPage<T> = {
  /**
   * Ce qui est encore SERVI à ce lecteur — l'éphémère lui-même, puis ce qu'il
   * cite. Une ligne morte pour lui mais encore dans sa grâce n'y est plus qu'une
   * pierre tombale (`withholdRawContent`), ou en est absente (`lapsed: 'drop'`).
   */
  readonly alive: T[];
  /** Les échéances propres des éphémères de la page, pour la projection servie. */
  readonly deadlines: ReadonlyMap<string, EphemeralReaderResolution>;
  /** Les échéances héritées de ce que chaque réponse cite ({@link withInheritedExpiry}). */
  readonly inherited: ReadonlyMap<string, Date>;
  /** #26334 — ce lecteur lit-il l'échéance de cette ligne ? Pour la projection servie. */
  readonly readsDeadline: DeadlineView;
};

/**
 * Les deux coupures de service d'une page lue par UN lecteur : l'éphémère échu
 * pour lui (#7451), puis la réponse à ce qui est mort pour lui (#8630).
 *
 * ─── CE DOC-COMMENT N'EST PAS UN PÉRIMÈTRE (#16578) ─────────────────────────
 *
 * Il énumérait ses portes — « recherche, fil, lien de partage ». Elles
 * l'appelaient toutes les trois, et la phrase était donc vraie ; elle se
 * relisait pourtant comme la LISTE DES PORTES QUI EN ONT BESOIN, et a servi
 * d'alibi à qui cherchait s'il en manquait une. Il en manquait DEUX, et toutes
 * deux servaient une bulle complète : `GET …/pinned-messages` (#16578) et
 * `GET /messages/:messageId` (#16581, par la forme unitaire ci-dessous).
 *
 * Une liste d'appelants écrite ici affirme deux choses — « ces portes
 * m'appellent », vérifiable en une commande, et « ce sont les portes qui
 * devraient m'appeler », presque jamais vérifiée. Elle n'est donc plus écrite :
 * la question se pose dans l'autre sens, et elle est outillée —
 * `grep -l 'prisma\.message\.' | xargs grep -L 'keepAliveForReader'`, croisé
 * avec « cette porte sert-elle `Message.content` à un lecteur ? ».
 *
 * ─── ET CETTE BORNE EST CELLE DU SERVICE, PAS CELLE DE LA SORTIE ────────────
 *
 * `D(u) + 1 h`. Une porte qui fait SORTIR le contenu vers un tiers — transfert,
 * téléchargement, publication — prend `contentStillVisibleToReader`, qui borne à
 * `D(u)` SANS grâce et lit la chaîne citée de façon CIBLÉE. Les deux gardent
 * « le même » éphémère et diffèrent d'une heure ; l'heure est le sujet. Avant
 * d'emprunter l'une ou l'autre, lire ce qu'elle GARDE, pas ce qu'elle lit.
 *
 * La case « chaîne citée CIBLÉE + borne de SERVICE » n'existe pas : elle est
 * celle qu'une porte UNITAIRE de service voudrait, et son absence est suivie en
 * #16582. Celle-ci lit la chaîne par un balayage PLAFONNÉ (#4165) qui SERT
 * quand il échoue (#9625) — juste pour une page, trop lâche pour une porte qui
 * décide seule.
 *
 * ─── LA GRÂCE SERT UNE BULLE, PLUS JAMAIS UN CONTENU (#18556) ───────────────
 *
 * Entre `D(u)` et `D(u) + 1 h` la ligne reste rendue, pour qu'un appareil en
 * retard apprenne qu'elle a brûlé. Elle sortait ENTIÈRE par chaque porte qui
 * passe ici — recherche, épingles, fil, synchronisation, mentions, favoris,
 * lien de partage. Elle est désormais vidée ICI, sur la ligne brute, avant
 * toute projection : aucune porte n'a à s'en souvenir, et celle qu'on ajoutera
 * demain ne peut pas l'oublier. Une porte dont une bulle vide n'a aucun sens
 * (une recherche trouve par le contenu) demande `lapsed: 'drop'`.
 */
export type ReaderPageOptions = {
  /** Le sort d'une ligne morte pour ce lecteur, encore dans sa grâce. Défaut : la pierre tombale. */
  readonly lapsed?: 'tombstone' | 'drop';
};

export async function keepAliveForReader<T extends ReaderPageRow>(
  prisma: QuoteCascadePrisma & LifetimeDeadlineDb,
  rows: readonly T[],
  readerParticipantId: string | undefined,
  now: Date = new Date(),
  options: ReaderPageOptions = {},
): Promise<ReaderPage<T>> {
  const page = await aliveForReader(prisma, rows, readerParticipantId, now, options);
  return { ...page, readsDeadline: await lifetimeDeadlineView(prisma, { rows: page.alive, readerParticipantIds: [readerParticipantId], now }) };
}

async function aliveForReader<T extends ReaderPageRow>(
  prisma: QuoteCascadePrisma,
  rows: readonly T[],
  readerParticipantId: string | undefined,
  now: Date,
  options: ReaderPageOptions,
): Promise<Omit<ReaderPage<T>, 'readsDeadline'>> {
  const within = rows.filter((row) => isWithinMessageLifetime(row, now));
  const deadlines = await loadEphemeralReaderDeadlines(prisma, within, readerParticipantId);
  const rootAlive = within.filter((row) => isEphemeralServableToReader(row, deadlines.get(row.id), now));
  const inherited = await loadInheritedEphemeralDeadlines(prisma, rootAlive, readerParticipantId);
  const served = rootAlive.filter((row) => isServableThroughQuotes(inherited, row.id, now));
  const lapsed = (row: T) => isLapsedForReader(row, deadlines.get(row.id), inherited.get(row.id), now);
  return {
    alive:
      options.lapsed === 'drop'
        ? served.filter((row) => !lapsed(row))
        : served.map((row) => (lapsed(row) ? withholdRawContent(row) : row)),
    deadlines,
    inherited,
  };
}

/**
 * Les mêmes deux coupures, pour une page qui TRAVERSE les conversations
 * (#16583).
 *
 * ─── POURQUOI UNE SECONDE FORME, ET PAS UN APPEL DE PLUS ────────────────────
 *
 * `MessageStatusEntry` est indexé par `Participant.id`, et un `Participant` est
 * scopé par CONVERSATION : une liste qui mêle plusieurs conversations n'a pas
 * UNE clé de lecteur, elle en a une par conversation. Passer une clé unique à
 * {@link keepAliveForReader} sur une telle page lirait les échéances du lecteur
 * dans la seule conversation d'où vient sa clé — et les messages des autres
 * paraîtraient « décompte pas démarré », donc servis. La porte échouerait en
 * montrant PLUS, exactement ce qu'elle ne doit jamais faire.
 *
 * `globalMessageSearch.servableForReader` résolvait déjà ce problème chez lui,
 * en groupant par conversation. Cette unité en est le site PARTAGÉ : la boucle
 * n'est plus à retaper, et c'est ce qui compte — une règle qu'il faut récrire à
 * chaque site est une règle qu'un site finira par ne pas avoir.
 *
 * La carte est un PARAMÈTRE, jamais une requête interne : les deux appelants la
 * tiennent déjà d'une lecture qu'ils font pour d'autres raisons (la portée
 * d'accès pour la recherche, la participation du lecteur pour les mentions), et
 * la relire ici doublerait une requête sans rien apprendre.
 *
 * Une conversation ABSENTE de la carte reçoit `undefined` — soit « aucune
 * échéance de lecteur », soit la posture de {@link keepAliveForReader} : servi
 * SANS décompte, jamais le décompte d'un autre.
 */
export async function keepAliveForReaderAcrossConversations<
  T extends ReaderPageRow & { readonly conversationId: string },
>(
  prisma: QuoteCascadePrisma & LifetimeDeadlineDb,
  rows: readonly T[],
  participantByConversation: ReadonlyMap<string, string | undefined>,
  now: Date = new Date(),
  options: ReaderPageOptions = {},
): Promise<ReaderPage<T>> {
  if (rows.length === 0) return { alive: [], deadlines: new Map(), inherited: new Map(), readsDeadline: NO_DEADLINE_READ };

  const byConversation = new Map<string, T[]>();
  for (const row of rows) {
    const bucket = byConversation.get(row.conversationId);
    if (bucket) bucket.push(row);
    else byConversation.set(row.conversationId, [row]);
  }

  const pages = await Promise.all(
    [...byConversation].map(([conversationId, group]) =>
      aliveForReader(prisma, group, participantByConversation.get(conversationId), now, options),
    ),
  );

  const deadlines = new Map<string, EphemeralReaderResolution>();
  const inherited = new Map<string, Date>();
  for (const page of pages) {
    for (const [id, resolution] of page.deadlines) deadlines.set(id, resolution);
    for (const [id, deadline] of page.inherited) inherited.set(id, deadline);
  }

  // L'ordre d'ENTRÉE est rendu, pas l'ordre des groupes : cette unité garde une
  // page, elle ne la trie pas — l'appelant a déjà choisi son `orderBy`.
  // Les lignes rendues sont celles de chaque PAGE — une pierre tombale y a
  // remplacé la ligne morte —, jamais les lignes d'entrée refiltrées.
  const servedById = new Map(pages.flatMap((page) => page.alive).map((row) => [row.id, row] as const));
  const alive = rows.flatMap((row) => {
    const served = servedById.get(row.id);
    return served ? [served] : [];
  });
  // Une conversation dont le lecteur n'est pas résolu ne montre pas d'échéance : ses propres messages y passeraient pour reçus.
  const identified = alive.filter((row) => participantByConversation.get(row.conversationId));
  return {
    alive,
    deadlines,
    inherited,
    readsDeadline: await lifetimeDeadlineView(prisma, { rows: identified, readerParticipantIds: participantByConversation.values(), now }),
  };
}

export type QuoteDescendant = { readonly id: string; readonly conversationId: string };

/**
 * Les réponses VIVANTES qui citent `rootIds`, transitivement — ce qu'une mort
 * entraîne. Bornée : au-delà, le reste attend la lecture, qui le retient déjà
 * (`loadInheritedEphemeralDeadlines`).
 */
export async function loadQuoteDescendants(
  prisma: Pick<PrismaClient, 'message'>,
  rootIds: readonly string[],
  cap: number = MAX_CASCADE_DESCENDANTS,
): Promise<QuoteDescendant[]> {
  const collected = new Map<string, QuoteDescendant>();
  const visited = new Set(rootIds);
  let frontier = distinct(rootIds);
  try {
    for (let depth = 0; depth < MAX_QUOTE_DEPTH && frontier.length > 0 && collected.size < cap; depth++) {
      const found = (await prisma.message.findMany({
        where: { replyToId: { in: frontier }, ...unsetOrNull('deletedAt') },
        select: { id: true, conversationId: true },
        take: cap - collected.size,
      })) as QuoteDescendant[];
      const fresh = found.filter((row) => !visited.has(row.id));
      for (const row of fresh) {
        visited.add(row.id);
        collected.set(row.id, row);
      }
      frontier = fresh.map((row) => row.id);
    }
  } catch (err) {
    logger.warn('quote cascade descendants failed', { rootIds, err });
  }
  if (collected.size >= cap) logger.info('quote cascade saturated', { rootIds, cap });
  return [...collected.values()];
}

/** Même plafond que la lecture des échéances d'une page (#4165). */
const AUDIENCE_SCAN_CAP = 2000;

/**
 * Pour une réponse diffusée à la room (`message:new`, `message:edited`) : les
 * lecteurs, par clé de room personnelle (`userId ?? participantId`), pour qui
 * un message de la chaîne citée depuis `quotedId` (lui compris) est déjà mort,
 * avec la plus proche de ces morts. L'auteur de chaque maillon n'y figure
 * jamais pour son propre maillon : sa règle reste la sienne.
 *
 * Ne lève jamais. `complete: false` (lecture tombée, ou tranche pleine) : des
 * morts peuvent manquer. Une sortie qui porte le texte sans savoir le sceller
 * se tait alors ; « personne » et « je ne sais pas » ne se confondent pas (#26183).
 */
/** `quotedAt` : la date du message cité, lue avec sa chaîne ; `null` quand sa ligne n'a pas pu être lue (#26215). */
export type QuoteCascadeAudience = { readonly deaths: ReadonlyMap<string, Date>; readonly complete: boolean; readonly quotedAt: Date | null };

export async function readQuoteCascadeAudience(
  prisma: QuoteCascadePrisma,
  quotedId: string | null | undefined,
  now: Date = new Date(),
): Promise<QuoteCascadeAudience> {
  if (!quotedId) return { deaths: new Map(), complete: true, quotedAt: null };
  try {
    const nodes = await loadAncestry(prisma, [quotedId]);
    const quotedAt = nodes.get(quotedId)?.createdAt ?? null;
    const ephemeral = chainFrom(quotedId, nodes).filter((node) => hasPerReaderEphemeralDeadline(node));
    if (ephemeral.length === 0) return { deaths: new Map(), complete: true, quotedAt };

    const entries = (await prisma.messageStatusEntry.findMany({
      where: { messageId: { in: ephemeral.map((node) => node.id) }, ephemeralExpiresAt: { lte: now } },
      select: {
        messageId: true,
        participantId: true,
        ephemeralExpiresAt: true,
        participant: { select: { userId: true } },
      },
      take: AUDIENCE_SCAN_CAP,
    })) as Array<{
      messageId: string;
      participantId: string;
      ephemeralExpiresAt: Date | null;
      participant: { userId: string | null } | null;
    }>;

    const senderOf = new Map(ephemeral.map((node) => [node.id, node.senderId] as const));
    const audience = new Map<string, Date>();
    for (const entry of entries) {
      const at = entry.ephemeralExpiresAt;
      if (!(at instanceof Date) || at.getTime() > now.getTime()) continue;
      if (entry.participantId === senderOf.get(entry.messageId)) continue;
      const key = entry.participant?.userId ?? entry.participantId;
      const known = audience.get(key);
      if (!known || at.getTime() < known.getTime()) audience.set(key, at);
    }
    return { deaths: audience, complete: entries.length < AUDIENCE_SCAN_CAP, quotedAt };
  } catch (err) {
    logger.warn('quote cascade audience failed', { quotedId, err });
    return { deaths: new Map(), complete: false, quotedAt: null };
  }
}

export type QueueReader = { readonly key: string; readonly isAnonymous: boolean };

/**
 * Parmi ces réponses, celles qui sont mortes pour CE lecteur : un message de
 * leur chaîne citée est échu pour lui, et il n'en est pas l'auteur. `unproven` :
 * la lecture n'a rien dit de celles-là ; les autres sont hors de cause.
 */
export async function readRepliesDeadForReader(
  prisma: QuoteCascadePrisma & Pick<PrismaClient, 'participant'>,
  replies: readonly QuotingRow[],
  reader: QueueReader,
  now: Date = new Date(),
): Promise<{ readonly dead: ReadonlySet<string>; readonly unproven: ReadonlySet<string> }> {
  const quoting = replies.filter((row) => Boolean(row.replyToId));
  let suspects = quoting;
  try {
    if (quoting.length === 0) return { dead: new Set(), unproven: new Set() };
    const nodes = await loadAncestry(prisma, quoting.map((row) => row.replyToId as string));
    const ephemeralOf = (row: QuotingRow) => chainFrom(row.replyToId, nodes).filter((node) => hasPerReaderEphemeralDeadline(node));
    suspects = quoting.filter((row) => ephemeralOf(row).length > 0);
    if (suspects.length === 0) return { dead: new Set(), unproven: new Set() };
    // Par ids de participant, jamais par `participant: { userId }` : ce filtre de relation parcourt la collection (#10831).
    const readerIds = reader.isAnonymous ? [reader.key] : await accountParticipantIds(prisma, reader.key);
    const lapsed = await prisma.messageStatusEntry.findMany({
      where: {
        messageId: { in: distinct(suspects.flatMap(ephemeralOf).map((node) => node.id)) },
        ephemeralExpiresAt: { lte: now },
        participantId: { in: readerIds },
      },
      select: { messageId: true, participantId: true },
      take: AUDIENCE_SCAN_CAP,
    });
    if (lapsed.length >= AUDIENCE_SCAN_CAP) return { dead: new Set(), unproven: new Set(suspects.map((row) => row.id)) };
    const over = new Set(lapsed.filter((entry) => nodes.get(entry.messageId)?.senderId !== entry.participantId).map((entry) => entry.messageId));
    return { dead: new Set(suspects.filter((row) => ephemeralOf(row).some((node) => over.has(node.id))).map((row) => row.id)), unproven: new Set() };
  } catch (err) {
    logger.warn('replies dead for reader unreadable', { replies: suspects.length, err });
    return { dead: new Set(), unproven: new Set(suspects.map((row) => row.id)) };
  }
}
