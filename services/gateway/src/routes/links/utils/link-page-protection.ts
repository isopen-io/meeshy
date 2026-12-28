import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { messageProtection } from '@meeshy/shared/utils/message-protection';
import { withInheritedExpiry, type ReaderPage } from '../../../services/messaging/quoteCascade';
import { isSealedAtRest, revealAtRestRows } from '../../../services/messaging/serverAtRest';
import { gatewayKeyring } from '../../../services/messaging/atRestTranslationSource';
import { withholdRawContent } from '../../conversations/ephemeralTombstone';
import { mapMessageProtectionFields } from '../../conversations/messageProtectionProjection';

/** Qui ne participe pas voit la bulle et ses marques, jamais le texte d'un message protégé ou scellé. */
const withheldFromStranger = <T extends object>(row: T): T => {
  const { viewOnce, blurred, ephemeral } = messageProtection(row);
  return viewOnce || blurred || ephemeral || isSealedAtRest(row) ? withholdRawContent(row) : row;
};

/**
 * La page de messages d'un lien, telle que ses deux adresses la servent : la fiche (`GET /links/:identifier`) et
 * le fil (`GET /links/:identifier/messages`). `page` ne porte plus que ce qui vit encore pour ce lecteur
 * (`keepAliveForReader`) ; `readerParticipantId` absent veut dire que le lecteur ne participe pas.
 */
export async function formatLinkPage<Row extends { readonly id: string }, Served extends { readonly id: string }>(
  prisma: PrismaClient,
  page: ReaderPage<Row>,
  readerParticipantId: string | undefined,
  format: (row: Row) => Served,
): Promise<Served[]> {
  const servable = readerParticipantId === undefined ? page.alive.map(withheldFromStranger) : page.alive;
  const opened = await revealAtRestRows(servable, gatewayKeyring(prisma));
  return opened.map((row) => withInheritedExpiry(
    { ...format(row), expiresAt: mapMessageProtectionFields(row, page.deadlines.get(row.id)).expiresAt },
    page.inherited,
  ));
}
