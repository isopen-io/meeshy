/**
 * Nommer ce qu'un signalement DÉSIGNE (#8876, § 6.4).
 *
 * Un `Report` porte `reportedType` + `reportedEntityId` — un couple polymorphe,
 * sans relation Prisma. La console affichait donc « message 66e… » là où le
 * modérateur veut lire « Message d'Awa Diop dans Famille ». L'entité signalée et
 * les deux personnes (signalant, modérateur) se résolvent ici, PAR LOT : une
 * requête par genre présent dans la page, jamais une par ligne, aucune pour un
 * genre absent.
 *
 * ## Ce que la page sert du contenu, et ce qu'elle retient
 *
 * `excerpt` — un extrait de ce qui a été signalé — n'est servi qu'avec
 * `canModerateContent`, et JAMAIS pour un contenu protégé. La protection d'un
 * message est celle que tout le dépôt applique (`messageContentIsProtected` :
 * vue unique, flou, effet masquant, éphémère consommé, chiffré) ; celle d'une
 * publication est son audience restreinte (PRIVATE, ONLY, EXCEPT) — le signalant
 * a pu voir ce que l'auteur n'a pas publié au monde. Un contenu retiré
 * (`deletedAt`) n'a pas d'extrait non plus : le retrait est une décision de
 * modération qu'on ne contourne pas en relisant le texte.
 *
 * Une exception, et une seule (#14689) : le message masqué par l'OBSOLESCENCE de
 * sa conversation. Rendre une conversation obsolète pose sur chaque message vivant
 * le MÊME instant que `Conversation.deletedAt` (et programme `purgeAfter`) ; ces
 * 48 h sont la fenêtre de modération (#14691). Tant que le signalement est ouvert
 * (`pending`, `under_review` ; tout autre statut ferme), son extrait reste servi.
 * Un message retiré à un autre instant — par son auteur ou par la modération —
 * garde son masque, et les protections de contenu s'appliquent inchangées.
 *
 * Le masque DIT qu'il masque : `isProtected: true` et `excerpt: null` — la
 * console écrit « Contenu protégé », jamais un vide qui se lirait comme « pas de
 * texte ».
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  discoverConversationIdsByMessageIds,
  withOrphanedSenderRepair,
} from '../../services/messaging/withOrphanedSenderRepair';
import { messageContentIsProtected, messageContentProtectionSelect } from './media-protection';
import {
  loadConversationNamePreviews,
  servedNamePreview,
  type ConversationNamePreview,
} from './conversation-name-preview';
import type { AdminViewer } from './oversight-viewer';
import {
  ADMIN_PERSON_SELECT,
  distinctObjectIds,
  loadAdminPeople,
  personLabel,
  toAdminPerson,
  type AdminPersonRef,
} from './oversight-people';
import { OPEN_REPORT_STATUSES } from '../../services/reports/priorityQueue';
import { stickerFromMetadata } from '../../services/stickers/messageSticker';
import type { StickerRef } from '@meeshy/shared/types/sticker-ref';

const EXCERPT_LENGTH = 120;
const POST_KINDS: ReadonlySet<string> = new Set(['post', 'story', 'reel', 'status']);
const OPEN_STATUSES: ReadonlySet<string> = new Set(OPEN_REPORT_STATUSES);
const RESTRICTED_AUDIENCES: ReadonlySet<string> = new Set(['PRIVATE', 'ONLY', 'EXCEPT', 'CLOSE', 'BLOOD']);

export type ReportedEntity = {
  readonly type: string;
  readonly id: string;
  readonly label: string | null;
  readonly owner: AdminPersonRef | null;
  readonly excerpt: string | null;
  /**
   * #23142 — la référence du sticker que porte le message ou le commentaire signalé, sous la MÊME porte
   * que l'extrait ; son texte est l'extrait. Un sticker hérité n'en a pas.
   */
  readonly sticker: StickerRef | null;
  readonly isProtected: boolean;
  readonly deleted: boolean;
  readonly conversation: { readonly id: string; readonly title: string | null } | null;
  /**
   * De quoi nommer la conversation visée quand elle n'a pas de titre — la conversation
   * signalée elle-même, ou celle où se trouve le message signalé : trois membres actifs au
   * plus (`participants`) et l'effectif actif (`total`). Présents seulement pour le rang
   * d'administration (`canSeeConversationMembers`) : qui parle à qui est l'inventaire.
   */
  readonly participants?: ConversationNamePreview['participants'];
  readonly total?: number;
};

type RawReport = {
  readonly status?: string | null;
  readonly reportedType?: string | null;
  readonly reportedEntityId?: string | null;
  readonly reporterId?: string | null;
  readonly moderatorId?: string | null;
};

export type EnrichedReport<Row extends RawReport> = Row & {
  readonly reporter: AdminPersonRef | null;
  readonly moderator: AdminPersonRef | null;
  readonly reportedEntity: ReportedEntity | null;
};

type Resolved = Omit<ReportedEntity, 'type' | 'id' | 'participants' | 'total'> & { readonly conversationId?: string };

const UNKNOWN: Resolved = {
  label: null,
  owner: null,
  excerpt: null,
  sticker: null,
  isProtected: false,
  deleted: false,
  conversation: null,
};

const GONE: Resolved = { ...UNKNOWN, deleted: true };

const clean = (text: string | null | undefined): string | null => {
  const trimmed = text?.trim();
  return trimmed ? trimmed : null;
};

const clip = (text: string | null | undefined): string | null => {
  const trimmed = clean(text);
  if (trimmed === null) return null;
  return trimmed.length > EXCERPT_LENGTH ? `${trimmed.slice(0, EXCERPT_LENGTH)}…` : trimmed;
};

const idsOfKinds = (reports: readonly RawReport[], kinds: ReadonlySet<string>): string[] =>
  distinctObjectIds(
    reports.filter((report) => kinds.has(report.reportedType ?? '')).map((report) => report.reportedEntityId)
  );

const idsOfKind = (reports: readonly RawReport[], kind: string): string[] =>
  idsOfKinds(reports, new Set([kind]));

async function lookup<Row extends { id: string }>(
  ids: readonly string[],
  read: (ids: string[]) => Promise<Row[]>
): Promise<ReadonlyMap<string, Row>> {
  if (ids.length === 0) return new Map();
  const rows = await read([...ids]);
  return new Map(rows.map((row) => [row.id, row]));
}

/** Le propriétaire d'un message : le compte derrière l'expéditeur, ou l'invité nommé tel qu'il s'est présenté. */
function messageOwner(sender: {
  readonly id: string;
  readonly displayName: string;
  readonly avatar: string | null;
  readonly user: AdminPersonRef | null;
}): AdminPersonRef {
  return (
    toAdminPerson(sender.user) ?? {
      id: sender.id,
      username: '',
      displayName: clean(sender.displayName),
      avatar: sender.avatar,
    }
  );
}

const CONVERSATION_SELECT = { id: true, title: true, deletedAt: true, purgeAfter: true } as const;

type ConversationObsolescence = {
  readonly deletedAt?: Date | null;
  readonly purgeAfter?: Date | null;
};

/** Le message n'a été masqué QUE par l'obsolescence de sa conversation : même instant, purge programmée. */
const maskedByObsolescence = (
  messageDeletedAt: Date | null,
  conversation: ConversationObsolescence | undefined
): boolean =>
  messageDeletedAt !== null &&
  conversation?.deletedAt != null &&
  conversation.purgeAfter != null &&
  conversation.deletedAt.getTime() === messageDeletedAt.getTime();

export type EnrichmentOptions = {
  readonly canSeeExcerpt: boolean;
  readonly canSeeConversationMembers: boolean;
};

/** Ce que ce lecteur reçoit : l'extrait selon `canModerateContent`, les membres selon le rang d'administration. */
export const enrichmentFor = (viewer: AdminViewer): EnrichmentOptions => ({
  canSeeExcerpt: viewer.can('canModerateContent'),
  canSeeConversationMembers: viewer.hasAdminRank,
});

export async function enrichReports<Row extends RawReport>(
  prisma: PrismaClient,
  reports: readonly Row[],
  options: EnrichmentOptions
): Promise<EnrichedReport<Row>[]> {
  if (reports.length === 0) return [];

  const messageIds = idsOfKind(reports, 'message');
  const conversationIds = idsOfKind(reports, 'conversation');
  const communityIds = idsOfKind(reports, 'community');
  const postIds = idsOfKinds(reports, POST_KINDS);
  const commentIds = idsOfKind(reports, 'comment');
  const soundIds = idsOfKind(reports, 'sound');

  const [people, messages, conversations, communities, posts, comments, sounds] = await Promise.all([
    loadAdminPeople(prisma, [
      ...reports.map((report) => report.reporterId),
      ...reports.map((report) => report.moderatorId),
      ...idsOfKind(reports, 'user'),
    ]),
    // `Message.sender` est une relation REQUISE : un expéditeur disparu ferait
    // rejeter TOUTE la page de signalements (#6516). Un signalement désigne un
    // message par id seul — la portée de la réparation se DÉCOUVRE.
    lookup(messageIds, (ids) =>
      withOrphanedSenderRepair(
        { prisma, conversationIds: discoverConversationIdsByMessageIds(prisma, ids) },
        () =>
          prisma.message.findMany({
            where: { id: { in: ids } },
            select: {
              id: true,
              content: true,
              metadata: true,
              conversationId: true,
              deletedAt: true,
              ...messageContentProtectionSelect,
              sender: {
                select: {
                  id: true,
                  displayName: true,
                  avatar: true,
                  user: { select: ADMIN_PERSON_SELECT },
                },
              },
            },
            take: ids.length,
          })
      )
    ),
    lookup(conversationIds, (ids) =>
      prisma.conversation.findMany({
        where: { id: { in: ids } },
        select: CONVERSATION_SELECT,
        take: ids.length,
      })
    ),
    lookup(communityIds, (ids) =>
      prisma.community.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true, deletedAt: true, creator: { select: ADMIN_PERSON_SELECT } },
        take: ids.length,
      })
    ),
    lookup(postIds, (ids) =>
      prisma.post.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          content: true,
          visibility: true,
          deletedAt: true,
          author: { select: ADMIN_PERSON_SELECT },
        },
        take: ids.length,
      })
    ),
    lookup(commentIds, (ids) =>
      prisma.postComment.findMany({
        where: { id: { in: ids } },
        select: { id: true, content: true, metadata: true, deletedAt: true, author: { select: ADMIN_PERSON_SELECT } },
        take: ids.length,
      })
    ),
    lookup(soundIds, (ids) =>
      prisma.sound.findMany({
        where: { id: { in: ids } },
        select: { id: true, title: true, uploader: { select: ADMIN_PERSON_SELECT } },
        take: ids.length,
      })
    ),
  ]);

  const missingTitles = distinctObjectIds(
    [...messages.values()].map((message) => message.conversationId).filter((id) => !conversations.has(id))
  );
  const messageConversations = await lookup(missingTitles, (ids) =>
    prisma.conversation.findMany({
      where: { id: { in: ids } },
      select: CONVERSATION_SELECT,
      take: ids.length,
    })
  );
  const conversationOf = (conversationId: string) =>
    conversations.get(conversationId) ?? messageConversations.get(conversationId);
  const titleOf = (conversationId: string): string | null => clean(conversationOf(conversationId)?.title);

  const excerptIf = (allowed: boolean, text: string | null | undefined): string | null =>
    options.canSeeExcerpt && allowed ? clip(text) : null;
  const stickerIf = (allowed: boolean, metadata: unknown): StickerRef | null =>
    options.canSeeExcerpt && allowed ? stickerFromMetadata(metadata)?.ref ?? null : null;

  const resolve = (type: string, id: string, reportIsOpen: boolean): Resolved => {
    if (type === 'user') {
      const person = people.get(id);
      return person ? { ...UNKNOWN, label: personLabel(person).label } : GONE;
    }
    if (type === 'message') {
      const row = messages.get(id);
      if (!row) return GONE;
      const isProtected = messageContentIsProtected(row);
      const deleted = row.deletedAt !== null;
      const readable =
        !deleted || (reportIsOpen && maskedByObsolescence(row.deletedAt, conversationOf(row.conversationId)));
      return {
        label: null,
        owner: messageOwner({ ...row.sender, user: toAdminPerson(row.sender.user) }),
        excerpt: excerptIf(!isProtected && readable, row.content),
        sticker: stickerIf(!isProtected && readable, row.metadata),
        isProtected,
        deleted,
        conversation: { id: row.conversationId, title: titleOf(row.conversationId) },
        conversationId: row.conversationId,
      };
    }
    if (type === 'conversation') {
      const row = conversations.get(id);
      return row ? { ...UNKNOWN, label: clean(row.title), conversationId: row.id } : GONE;
    }
    if (type === 'community') {
      const row = communities.get(id);
      return row
        ? { ...UNKNOWN, label: clean(row.name), owner: toAdminPerson(row.creator), deleted: row.deletedAt !== null }
        : GONE;
    }
    if (POST_KINDS.has(type)) {
      const row = posts.get(id);
      if (!row) return GONE;
      const isProtected = RESTRICTED_AUDIENCES.has(row.visibility);
      const deleted = row.deletedAt !== null;
      return {
        ...UNKNOWN,
        owner: toAdminPerson(row.author),
        excerpt: excerptIf(!isProtected && !deleted, row.content),
        isProtected,
        deleted,
      };
    }
    if (type === 'comment') {
      const row = comments.get(id);
      if (!row) return GONE;
      const deleted = row.deletedAt !== null;
      return {
        ...UNKNOWN,
        owner: toAdminPerson(row.author),
        excerpt: excerptIf(!deleted, row.content),
        sticker: stickerIf(!deleted, row.metadata),
        deleted,
      };
    }
    if (type === 'sound') {
      const row = sounds.get(id);
      return row ? { ...UNKNOWN, label: clean(row.title), owner: toAdminPerson(row.uploader) } : GONE;
    }
    return UNKNOWN;
  };

  const resolvedByReport = reports.map((report) =>
    report.reportedType && report.reportedEntityId
      ? resolve(report.reportedType, report.reportedEntityId, OPEN_STATUSES.has(report.status ?? ''))
      : null
  );

  const previews = await loadConversationNamePreviews(
    prisma,
    resolvedByReport.flatMap((resolved) =>
      resolved?.conversationId === undefined
        ? []
        : [{ id: resolved.conversationId, title: titleOf(resolved.conversationId) }]
    ),
    { allowed: options.canSeeConversationMembers }
  );

  return reports.map((report, index) => {
    const resolved = resolvedByReport[index];
    if (!report.reportedType || !report.reportedEntityId || !resolved) {
      return {
        ...report,
        reporter: report.reporterId ? (people.get(report.reporterId) ?? null) : null,
        moderator: report.moderatorId ? (people.get(report.moderatorId) ?? null) : null,
        reportedEntity: null,
      };
    }
    const { conversationId, ...entity } = resolved;
    return {
      ...report,
      reporter: report.reporterId ? (people.get(report.reporterId) ?? null) : null,
      moderator: report.moderatorId ? (people.get(report.moderatorId) ?? null) : null,
      reportedEntity: {
        type: report.reportedType,
        id: report.reportedEntityId,
        ...entity,
        ...(conversationId === undefined ? {} : servedNamePreview(previews.get(conversationId))),
      },
    };
  });
}
