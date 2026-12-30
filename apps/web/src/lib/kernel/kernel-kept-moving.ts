import { readKernelKept, type KernelKeptReading } from '@meeshy/shared/types/kernel-kept';

import { sameBytes, type Bytes } from './bytes';
import { withKey } from './kernel-code-door';
import { openManifestText, unwrapItemKey, wrapItemKey } from './kernel-crypto';
import { openConvertedKey, sealConvertedKey } from './kernel-deposit-crypto';
import { KernelLeftDuringOperation } from './kernel-laws';
import type { KernelItemMove, KernelService } from './kernel-service';
import type { KernelFolder, KernelItemRow } from './kernel-wire';

/** La passerelle prend au plus cela d'un coup. */
const MOVE_BATCH = 50;

export type KernelMovingHost = {
  epoch(): number;
  session(): string;
  /** Une copie, à effacer ; lève si le dossier s'est refermé. */
  categoryKey(folder: KernelFolder): Bytes;
};

export type KernelKeptMove = { readonly from: KernelFolder; readonly to: KernelFolder; /** Absent : tout part. */ readonly belongs?: (row: KernelItemRow, reading: KernelKeptReading) => boolean };
/** `left` : combien restent, leur clé ne s'ouvrant pas ici ou la passerelle ne les ayant pas pris. Ceux que `belongs` écarte n'y comptent pas. */
export type KernelKeptMoved = { readonly ids: readonly string[]; readonly left: number };

type Ends = { readonly from: Bytes; readonly to: Bytes };

/**
 * La même clé d'élément, sous celle de l'autre dossier. L'ancienne enveloppe ne revient pas : la nouvelle se ROUVRE ici avant de
 * partir. Elle garde la donnée associée d'origine, qu'un ajout sans code converti porte encore. `null` : il ne peut pas partir.
 */
async function rewrapped(row: KernelItemRow, { from, to }: Ends, belongs: KernelKeptMove['belongs']): Promise<KernelItemMove | 'stays' | null> {
  if (row.wrappedDek === '') return null;
  const [open, seal] = row.isDeposit ? [openConvertedKey, sealConvertedKey] : [unwrapItemKey, wrapItemKey];
  return withKey(await open(row.wrappedDek, from, row.clientItemId), async (dek) => {
    if (belongs !== undefined && !belongs(row, readKernelKept(await openManifestText(row.encryptedManifest, dek), row.partCount))) return 'stays';
    const wrappedDek = await seal(dek, to, row.clientItemId);
    const isSound = await withKey(await open(wrappedDek, to, row.clientItemId), async (reopened) => sameBytes(reopened, dek));
    return isSound ? { id: row.id, wrappedDek } : null;
  });
}

/**
 * Range des éléments gardés d'un dossier à un autre (#26896) : ni le manifeste ni le contenu ne se rechiffrent. Rien ne part avant
 * que tout soit lu, car une ligne qui change de dossier pendant la lecture décalerait la page suivante.
 */
export async function moveKept(service: Pick<KernelService, 'items' | 'moveItems'>, host: KernelMovingHost, { from, to, belongs }: KernelKeptMove): Promise<KernelKeptMoved> {
  const startedAt = host.epoch();
  const session = host.session();
  const check = (): void => {
    if (host.epoch() !== startedAt) throw new KernelLeftDuringOperation();
  };
  const withEnds = <T>(use: (ends: Ends) => Promise<T>): Promise<T> => withKey(host.categoryKey(from), (held) => withKey(host.categoryKey(to), (other) => use({ from: held, to: other })));

  const moves: KernelItemMove[] = [];
  const turned = new Set<string>();
  let left = 0;
  let cursor: string | null = null;
  do {
    const page: Awaited<ReturnType<KernelService['items']>> = await service.items(from, cursor, session);
    check();
    const rows = page.rows.filter(({ category }) => category === from);
    const judged = await withEnds((ends) => Promise.all(rows.map((row) => rewrapped(row, ends, belongs).catch(() => null))));
    left += judged.filter((row) => row === null).length;
    moves.push(...judged.filter((row) => row !== null && row !== 'stays'));
    cursor = page.nextCursor;
    if (cursor !== null && turned.has(cursor)) throw new Error('kernel: the folder never ends');
    if (cursor !== null) turned.add(cursor);
  } while (cursor !== null);

  const ids: string[] = [];
  for (let at = 0; at < moves.length; at += MOVE_BATCH) {
    check();
    const batch = moves.slice(at, at + MOVE_BATCH);
    const arrived = new Set(await service.moveItems({ from, to, items: batch }, session));
    ids.push(...batch.map(({ id }) => id).filter((id) => arrived.has(id)));
  }
  check();
  return { ids, left: left + moves.length - ids.length };
}
