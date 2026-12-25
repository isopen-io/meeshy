/**
 * La place d'un coffre, exacte sous des créations simultanées (#25158).
 *
 * On compte, on écrit sa ligne, puis on RECOMPTE : une ligne ne reste que si
 * tout ce qui est écrit tient, elle comprise. La dernière admise a donc vu
 * toutes les autres. Rien n'écrit le coffre : créer ne gêne pas son ouverture.
 *
 * Quand il y en a trop, l'ordre des identifiants départage, le même pour toutes
 * les requêtes : celles qu'il ne garde pas se retirent, les autres les
 * attendent. Une ligne neuve prend un identifiant plus grand que tous ceux déjà
 * en place, même tirés par une horloge en avance : ce qui est admis passe devant.
 */
import { ObjectId } from 'mongodb';
import type { KernelItem, Prisma } from '@meeshy/shared/prisma/client';
import { kernelPartKeys } from './kernel-erase';
import { settledWrite, type KernelPrisma } from './kernel-writes';

type Space = { readonly items: number; readonly bytes: number };

/** Un plafond : les lignes qu'il compte, ce qu'elles peuvent occuper, et le refus quand il est atteint. */
export type KernelRoom = {
  readonly where: Prisma.KernelItemWhereInput;
  readonly limit: Space;
  readonly full: () => Promise<Error>;
};

type Occupied = Space & { readonly lastId: string | null };

const EMPTY: Occupied = { items: 0, bytes: 0, lastId: null };
const TURN_MS = 50;
/** Les tours laissés aux autres pour se retirer. */
const PATIENCE = 10;
const MAX_TURNS = 30;

const plus = (used: Space, bytes: number): Space => ({ items: used.items + 1, bytes: used.bytes + bytes });
const holds = (limit: Space, used: Space): boolean => used.items <= limit.items && used.bytes <= limit.bytes;
const later = (a: string | null, b: string | null): string | null => ((a ?? '') > (b ?? '') ? a : b);

/** Un compte de lignes par palier, plutôt qu'une somme : elle dépasserait un entier de 32 bits. */
async function occupied(prisma: KernelPrisma, where: Prisma.KernelItemWhereInput): Promise<Occupied> {
  const buckets = await prisma.kernelItem.groupBy({ by: ['cipherSize'], where, _count: { _all: true }, _max: { id: true } });
  return buckets.reduce<Occupied>((used, { cipherSize, _count, _max }) => ({
    items: used.items + _count._all, bytes: used.bytes + cipherSize * _count._all, lastId: later(used.lastId, _max.id),
  }), EMPTY);
}

/**
 * Avant d'écrire : ce qui ne tiendrait pas ne s'écrit pas. `replacedId` : la ligne
 * que celle-ci remplace. Rend le plus grand identifiant déjà en place.
 */
export async function requireRoom(prisma: KernelPrisma, rooms: readonly KernelRoom[], bytes: number, replacedId?: string): Promise<string | null> {
  const used = await Promise.all(rooms.map(({ where }) => occupied(prisma, replacedId ? { AND: [where, { NOT: { id: replacedId } }] } : where)));
  const full = rooms.find(({ limit }, n) => !holds(limit, plus(used[n]!, bytes)));
  if (full) throw await full.full();
  return used.reduce<string | null>((last, { lastId }) => later(last, lastId), null);
}

/** Un identifiant neuf qui passe après `lastId`. */
export function idAfter(lastId: string | null): string {
  const id = new ObjectId().toHexString();
  if (!lastId || id > lastId) return id;
  return new ObjectId(ObjectId.generate(Number.parseInt(lastId.slice(0, 8), 16) + 1)).toHexString();
}

type Placed = Pick<KernelItem, 'id' | 'cipherSize' | 'storageKey' | 'partCount'>;

/** Combien de lignes suivent la mienne ; `null` : l'ordre des identifiants a rempli la place sans elle. */
async function linesAfter(prisma: KernelPrisma, { where, limit }: KernelRoom, item: Placed): Promise<number | null> {
  const rows = await prisma.kernelItem.findMany({ where, orderBy: { id: 'asc' }, select: { id: true, cipherSize: true } });
  const before = rows.filter(({ id }) => id < item.id).reduce<Space>((used, { cipherSize }) => {
    const next = plus(used, cipherSize);
    return holds(limit, next) ? next : used;
  }, EMPTY);
  return holds(limit, plus(before, item.cipherSize)) ? rows.filter(({ id }) => id > item.id).length : null;
}

/**
 * Rend la main quand tout tient, ligne de l'appelant comprise ; lève sinon.
 * `rooms` se relit à chaque tour, APRÈS l'écriture : c'est là que l'appelant
 * relit aussi si le coffre accepte encore cette ligne.
 *
 * Une ligne admise pendant que celle-ci s'écrivait peut passer après elle, et ne
 * se retirera pas. Qui attend renonce donc à son tour, la dernière d'abord : celle
 * d'avant trouve alors la place rendue.
 */
export async function settleRoom(prisma: KernelPrisma, item: Placed, rooms: () => Promise<readonly KernelRoom[]>, turn = 1): Promise<void> {
  const asked = await rooms();
  const used = await Promise.all(asked.map(({ where }) => occupied(prisma, where)));
  const full = asked.filter(({ limit }, n) => !holds(limit, used[n]!));
  if (full.length === 0) return;
  const after = await Promise.all(full.map((room) => linesAfter(prisma, room, item)));
  const lost = full.find((_, n) => after[n] === null || turn >= Math.min(PATIENCE + 2 * after[n]!, MAX_TURNS));
  if (lost) throw await lost.full();
  await new Promise((resolve) => setTimeout(resolve, TURN_MS));
  return settleRoom(prisma, item, rooms, turn + 1);
}

/**
 * Garde la ligne que l'appelant vient d'ÉCRIRE, ou la retire avec ses parts et
 * refuse. Son `_id` est neuf : le jeton ne se compare pas, un autre appel au même
 * sceau a pu le renouveler. Validée entre-temps, elle reste.
 */
export async function keepIfRoom<T extends Placed>(
  prisma: KernelPrisma,
  item: T,
  { rooms, removeFiles }: { readonly rooms: () => Promise<readonly KernelRoom[]>; readonly removeFiles: (keys: readonly string[]) => Promise<void> },
): Promise<T> {
  try {
    await settleRoom(prisma, item, rooms);
    return item;
  } catch (refusal) {
    const withdrawn = await settledWrite(prisma, (tx) => tx.kernelItem.deleteMany({ where: { id: item.id, state: 'PENDING' } }));
    if (withdrawn === 1) await removeFiles(kernelPartKeys(item));
    throw refusal;
  }
}
