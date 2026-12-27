/**
 * LE COMPOSITEUR UNIQUE DE LA LIGNE DE LISTE (#26660) : `GET /conversations` et `GET /sync?conversationRow=list` y
 * passent tous les deux. Une protection d'aperçu, une porte de présence ou un plancher posé ici vaut donc pour les
 * deux ; aucune route ne compose une ligne riche de son côté.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { loadListRowFacts, withVisiblePreviews } from './list-row-facts';
import { projectListRow } from './list-row-projection';
import { loadReaderSeats, seesExactMemberCount, type ListRowReader } from './list-row-reader';
import { completeListRows } from './list-rows';

export type ServedListRow = ReturnType<typeof projectListRow>;

export async function composeConversationListRows(
  prisma: PrismaClient,
  { rows: page, reader }: { readonly rows: Parameters<typeof completeListRows>[1]['rows']; readonly reader: ListRowReader },
): Promise<ServedListRow[]> {
  const complete = await completeListRows(prisma, { rows: page, viewerId: reader.viewerId, seesExactCount: seesExactMemberCount(reader) });
  const seats = await loadReaderSeats(prisma, complete.map((row) => row.id), reader);
  const rows = await withVisiblePreviews({ prisma, rows: complete, reader, seats });
  const facts = await loadListRowFacts({ prisma, rows, reader, seats });
  return rows.map((row) => projectListRow(row, facts));
}
