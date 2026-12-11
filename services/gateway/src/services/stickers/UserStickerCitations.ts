/**
 * LES CITATIONS D'UN STICKER DE BIBLIOTHÈQUE (#23143) : un message, un commentaire ou une publication qui
 * cite un `UserSticker` par son identifiant opaque. C'est ce que la lecture d'un tiers confronte à son
 * lecteur : le sticker se sert à son propriétaire, aux membres d'une conversation qui le cite et à l'audience
 * d'une publication qui le cite, à personne d'autre (décision #23141 § 5).
 *
 * `record` est l'unique porte d'écriture. L'envoi d'une `UserStickerRef` l'appelle, et la migration des
 * anciens messages aussi. Elle consigne un FAIT, sans juger qui a le droit de citer : cela revient à
 * l'appelant, et c'est une obligation de SÉCURITÉ (audit G3b) — une citation REND l'accès au sticker à tout
 * membre du sujet cité. L'appelant :
 *  - n'appelle `record` que si le citeur est le propriétaire, ou si `mayReadUserSticker` l'admet déjà ;
 *    sinon un ex-membre qui a gardé le `publicId` se rendrait l'accès en le citant ailleurs ;
 *  - prend `conversationId` et `postId` du message ou du commentaire EN BASE, jamais de la charge du client. Elle refuse un sticker qui n'existe pas, ou plus, et un sticker que la modération a retiré :
 * une citation neuve ne s'attache jamais à ce que la modération a sorti. Un sticker que son propriétaire a
 * retiré de sa bibliothèque, mais qu'un message garde, se cite encore : un transfert reste lisible.
 *
 * L'ordre ferme une fenêtre. Le sticker est d'abord MARQUÉ cité (`lastCitedAt`), par une écriture sur sa
 * propre ligne (`markStickerCited`, l'écrivain unique de la bibliothèque restant `StickerLibrary`), puis la
 * citation est rangée. Un retrait de la bibliothèque n'efface la ligne que si elle n'a jamais été citée, et
 * il le vérifie dans la même écriture que l'effacement. Les deux écritures portent sur le même document
 * Mongo, donc l'une voit toujours l'autre : un sticker qu'une citation nomme n'est jamais emporté, et une
 * ligne effacée avant sa marque n'est jamais citée.
 *
 * L'envoi l'appelle AVANT que le message ne devienne visible : une citation manquée laisserait un message
 * dont le sticker pourrait partir avec un retrait.
 *
 * `readersOf` est la LECTURE (#23143, G3b) : ce qui cite une ligne, les plus récentes d'abord, borné par
 * {@link STICKER_CITATION_READ_LIMIT}. Elle n'écrit rien et ne juge personne : la loi de lecture
 * (`userStickerReadAccess.ts`) confronte ces citations à son lecteur.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isStickerPublicId } from '@meeshy/shared/types/sticker-definition';
import { markStickerCited } from './StickerLibrary';

/** Ce qui cite : un message de sa conversation, un commentaire de sa publication, ou une publication. */
export type StickerCitationSubject =
  | { readonly kind: 'message'; readonly conversationId: string; readonly messageId: string }
  | { readonly kind: 'comment'; readonly postId: string; readonly commentId: string }
  | { readonly kind: 'post'; readonly postId: string };

export type StickerCitationInput = {
  /** L'identifiant OPAQUE du sticker, celui de la `UserStickerRef`. */
  readonly stickerId: string;
  readonly subject: StickerCitationSubject;
};

export type StickerCitationOutcome =
  | { readonly kind: 'recorded' }
  | { readonly kind: 'already-recorded' }
  | { readonly kind: 'unknown-sticker' }
  /** Retiré par la modération : aucune citation neuve. */
  | { readonly kind: 'withdrawn' }
  | { readonly kind: 'invalid-subject' };

/** Les citations qu'une lecture examine au plus : un sticker très cité ne fait pas lire une table entière. */
export const STICKER_CITATION_READ_LIMIT = 500;

/** Ce qui cite une ligne, rangé par famille. `commentId` nul : la publication elle-même cite. */
export type StickerCitationsOfRow = {
  readonly messages: readonly { readonly conversationId: string; readonly messageId: string }[];
  readonly posts: readonly { readonly postId: string; readonly commentId: string | null }[];
};

/** La seule lecture que la loi de lecture demande aux citations. */
export type StickerCitationReads = {
  readersOf(stickerRowId: string): Promise<StickerCitationsOfRow>;
};

export type UserStickerCitationsDeps = {
  readonly prisma: PrismaClient;
  readonly now?: () => Date;
};

const OBJECT_ID = /^[0-9a-f]{24}$/i;

const UNIQUE_VIOLATION = 'P2002';

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === UNIQUE_VIOLATION;

type CitationColumns = {
  readonly subject: string;
  readonly conversationId?: string;
  readonly messageId?: string;
  readonly postId?: string;
  readonly commentId?: string;
};

function columnsOf(subject: StickerCitationSubject): CitationColumns | null {
  switch (subject.kind) {
    case 'message':
      return OBJECT_ID.test(subject.conversationId) && OBJECT_ID.test(subject.messageId)
        ? { subject: `message:${subject.messageId}`, conversationId: subject.conversationId, messageId: subject.messageId }
        : null;
    case 'comment':
      return OBJECT_ID.test(subject.postId) && OBJECT_ID.test(subject.commentId)
        ? { subject: `comment:${subject.commentId}`, postId: subject.postId, commentId: subject.commentId }
        : null;
    case 'post':
      return OBJECT_ID.test(subject.postId) ? { subject: `post:${subject.postId}`, postId: subject.postId } : null;
  }
}

export class UserStickerCitations implements StickerCitationReads {
  private readonly prisma: PrismaClient;
  private readonly now: () => Date;

  constructor(deps: UserStickerCitationsDeps) {
    this.prisma = deps.prisma;
    this.now = deps.now ?? (() => new Date());
  }

  async record(input: StickerCitationInput): Promise<StickerCitationOutcome> {
    const columns = columnsOf(input.subject);
    if (columns === null) return { kind: 'invalid-subject' };
    if (!isStickerPublicId(input.stickerId)) return { kind: 'unknown-sticker' };

    const sticker = await this.prisma.userSticker.findFirst({
      where: { publicId: input.stickerId },
      select: { id: true, moderationHiddenAt: true },
    });
    if (!sticker) return { kind: 'unknown-sticker' };
    if (sticker.moderationHiddenAt) return { kind: 'withdrawn' };
    if (!(await markStickerCited(this.prisma, sticker.id, this.now()))) return { kind: 'unknown-sticker' };

    try {
      await this.prisma.userStickerCitation.create({ data: { stickerId: sticker.id, ...columns } });
      return { kind: 'recorded' };
    } catch (error) {
      if (isUniqueViolation(error)) return { kind: 'already-recorded' };
      throw error;
    }
  }

  async readersOf(stickerRowId: string): Promise<StickerCitationsOfRow> {
    if (!OBJECT_ID.test(stickerRowId)) return { messages: [], posts: [] };
    const rows = await this.prisma.userStickerCitation.findMany({
      where: { stickerId: stickerRowId },
      select: { conversationId: true, messageId: true, postId: true, commentId: true },
      orderBy: { createdAt: 'desc' },
      take: STICKER_CITATION_READ_LIMIT,
    });
    const present = (value: string | null | undefined): value is string => typeof value === 'string' && value.length > 0;
    return {
      messages: rows.flatMap((row) =>
        present(row.conversationId) && present(row.messageId) ? [{ conversationId: row.conversationId, messageId: row.messageId }] : [],
      ),
      posts: rows.flatMap((row) => (present(row.postId) ? [{ postId: row.postId, commentId: present(row.commentId) ? row.commentId : null }] : [])),
    };
  }
}
