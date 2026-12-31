/**
 * LE MOT CHERCHÉ DANS LES MESSAGES CHIFFRÉS AU REPOS du fil (#14367, #26229).
 *
 * La troisième moitié de la recherche d'une conversation : le contenu et les
 * traductions en clair se cherchent en base, ceux d'un message `server` ou
 * `hybrid` s'ouvrent d'abord (`atRestSearch.ts`). Même portée que les deux
 * autres : plancher, masquage personnel, curseur, loi de sortie.
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { sharedTranslationServerReadsMessage } from '@meeshy/shared/utils/shared-translation-eligibility';
import { applyPersonalHistoryHiding, type PersonalHistoryHiding } from '../../services/personalHistoryFilter';
import { discoverableBits } from '../../services/messaging/designatedMessages';
import { appearsInSearch } from '../../services/messaging/searchExitLaw';
import { scanAtRest, searchKeyring, type AtRestScan } from '../../services/messaging/atRestSearch';
import { isAtOrNewerThan, type CursorData } from '../../utils/keyset-cursor';
import { messageKeysetWindow } from './messages-cursor-window';
import type { OuvertureDeMedia } from './messages-media-kinds';
import { FOUND_ROW_SELECT, traductionContient, type EnsembleDeRechercheParams, type LigneTrouvee } from './messages-list-translated-term';

/** Une conversation passée au bout en bout ne se cherche plus par le serveur, ses anciens messages non plus. */
const serverStillReads = async (prisma: Pick<PrismaClient, 'conversation'>, conversationId: string): Promise<boolean> => {
  const conversation = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { encryptionMode: true } });
  return conversation !== null && sharedTranslationServerReadsMessage({
    conversationEncryptionMode: conversation.encryptionMode, messageIsEncrypted: false, messageEncryptionMode: null,
  });
};

export function messagesAtRestWithTerm(
  prisma: PrismaClient,
  { conversationId, base, hiding, term, wanted, served, mayGoLong }: EnsembleDeRechercheParams,
  /** Ce que la recherche en clair rend pour la même page. */
  /** La promesse que l'appelant attend, jamais une dérivée : celle-là, rejetée, n'aurait personne pour l'entendre. */
  inClear: Promise<{ readonly rows: readonly LigneTrouvee[] }>,
): Promise<AtRestScan<LigneTrouvee>> {
  const readable = applyPersonalHistoryHiding(base, hiding);
  return scanAtRest<LigneTrouvee>(prisma, {
    where: readable,
    also: discoverableBits(),
    keyring: searchKeyring(prisma),
    mayOpen: () => serverStillReads(prisma, conversationId),
    answers: ({ content, translations }) => (content ?? '').toLowerCase().includes(term) || traductionContient(translations, term),
    read: async (ids) => {
      const rows = (await prisma.message.findMany({
        where: { AND: [readable, { id: { in: [...ids] } }] },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: ids.length,
        select: FOUND_ROW_SELECT,
      })) as unknown as LigneTrouvee[];
      return served(rows.filter(appearsInSearch));
    },
    wanted,
    answeredDownTo: async (reached) => (await inClear).rows.some((row) => isAtOrNewerThan(row, reached)),
    mayGoLong,
  });
}

const NEWEST_FIRST = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];

const atOrNewerThan = ({ createdAt, id }: CursorData): Prisma.MessageWhereInput => ({
  OR: [messageKeysetWindow({ field: 'createdAt', side: 'higher', value: new Date(createdAt), id }) as Prisma.MessageWhereInput, { id }],
});

/** L'index des médias : les messages que la base ne sait y ranger qu'une fois OUVERTS. */
export type MediaAtRest = {
  /** Du plus récent au plus ancien ; aucun n'est déjà rendu par le prédicat en clair. */
  readonly ids: readonly string[];
  readonly stoppedAt: CursorData | null;
};

export async function mediaAtRest(prisma: PrismaClient, params: {
  readonly conversationId: string;
  /** La portée de la lecture, SANS le prédicat de la vue. */
  readonly scope: Prisma.MessageWhereInput;
  readonly hiding: PersonalHistoryHiding;
  readonly predicate: Prisma.MessageWhereInput;
  readonly ouverture: OuvertureDeMedia;
  readonly wanted?: number;
  readonly mayGoLong?: () => Promise<boolean>;
}): Promise<MediaAtRest> {
  const { conversationId, scope, hiding, predicate, ouverture, mayGoLong, wanted = Number.POSITIVE_INFINITY } = params;
  const readable = applyPersonalHistoryHiding(scope, hiding);
  const fragmentsByMessage = new Map<string, readonly string[]>();
  const { found, stoppedAt } = await scanAtRest<{ readonly id: string; readonly createdAt: Date }>(prisma, {
    where: { AND: [readable, ouverture.candidats] },
    translationsToo: false,
    keyring: searchKeyring(prisma),
    mayOpen: () => serverStillReads(prisma, conversationId),
    answers: ({ id, content }) => {
      const text = (content ?? '').toLowerCase();
      const carried = ouverture.fragments.filter((fragment) => text.includes(fragment));
      if (carried.length > 0) fragmentsByMessage.set(id, carried);
      return carried.length > 0;
    },
    read: async (ids) => {
      const opened = ouverture.predicat((fragment) => ids.filter((id) => fragmentsByMessage.get(id)?.includes(fragment)));
      const among = { id: { in: [...ids] } };
      const [indexed, readInClear] = await Promise.all([
        prisma.message.findMany({ where: { AND: [readable, opened, among] }, orderBy: NEWEST_FIRST, take: ids.length, select: { id: true, createdAt: true } }),
        prisma.message.findMany({ where: { AND: [readable, predicate, among] }, take: ids.length, select: { id: true } }),
      ]);
      const already = new Set(readInClear.map(({ id }) => id));
      return indexed.filter(({ id }) => !already.has(id));
    },
    wanted,
    answeredDownTo: async (reached) =>
      (await prisma.message.findFirst({ where: { AND: [readable, predicate, atOrNewerThan(reached)] }, select: { id: true } })) !== null,
    mayGoLong,
  });
  return { ids: found.map(({ id }) => id), stoppedAt };
}

/** Le prédicat de la page : l'index en clair, les messages ouverts de cette page, et rien de plus ancien que l'arrêt du balayage. */
export function withMediaAtRest(predicate: Prisma.MessageWhereInput, ids: readonly string[], stoppedAt: CursorData | null): Prisma.MessageWhereInput {
  return {
    AND: [
      { OR: [predicate, { id: { in: [...ids] } }] },
      ...(stoppedAt ? [atOrNewerThan(stoppedAt)] : []),
    ],
  };
}
