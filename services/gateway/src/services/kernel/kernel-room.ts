/**
 * La place d'un coffre, exacte sous des créations simultanées (#25158).
 *
 * On compte, on écrit sa ligne EN ATTENTE, puis on RECOMPTE : elle n'est admise
 * que si tout ce qui est écrit tient, elle comprise. La dernière admise a donc vu
 * toutes les autres. Rien n'écrit le coffre : créer ne gêne pas son ouverture.
 *
 * Quand il y en a trop, ce qui est admis garde sa place et l'ordre des
 * identifiants départage le reste, le même pour toutes les requêtes. La dernière
 * en attente tranche aussitôt ; une ligne que l'ordre garde attend que celles qui
 * la suivent se retirent, ou soient admises. Une place libre trouve donc preneur.
 *
 * L'attente se lit sur la ligne : l'empreinte de son jeton est préfixée, et
 * n'ouvre rien tant que la place n'est pas confirmée.
 */
import type { KernelItem, Prisma } from '@meeshy/shared/prisma/client';
import { kernelPartKeys } from './kernel-erase';
import { settledWrite, unset, type KernelPrisma } from './kernel-writes';

type Space = { readonly items: number; readonly bytes: number };

/** Un plafond : les lignes qu'il compte, ce qu'elles peuvent occuper, et le refus quand il est atteint. */
export type KernelRoom = {
  readonly where: Prisma.KernelItemWhereInput;
  readonly limit: Space;
  readonly full: () => Promise<Error>;
};

// ── L'attente ────────────────────────────────────────────────────────────────

const AWAITING = 'attente:';

/** `hash` : l'empreinte du jeton que la ligne portera, ou son identifiant. */
export const awaitingHash = (hash: string): string => `${AWAITING}${hash}`;
export const isAwaitingRoom = ({ depositTokenHash }: Pick<KernelItem, 'depositTokenHash'>): boolean => Boolean(depositTokenHash?.startsWith(AWAITING));

const WAITING = { depositTokenHash: { startsWith: AWAITING } };
const ADMITTED = { OR: [unset('depositTokenHash'), { NOT: WAITING }] };

// ── Le compte ────────────────────────────────────────────────────────────────

const plus = (a: Space, b: Space): Space => ({ items: a.items + b.items, bytes: a.bytes + b.bytes });
const line = (bytes: number): Space => ({ items: 1, bytes });
const holds = (limit: Space, used: Space): boolean => used.items <= limit.items && used.bytes <= limit.bytes;

/** Un compte de lignes par palier, plutôt qu'une somme : elle dépasserait un entier de 32 bits. */
async function usedSpace(prisma: KernelPrisma, ...where: Prisma.KernelItemWhereInput[]): Promise<Space> {
  const buckets = await prisma.kernelItem.groupBy({ by: ['cipherSize'], where: { AND: where }, _count: { _all: true } });
  return buckets.map(({ cipherSize, _count }) => ({ items: _count._all, bytes: cipherSize * _count._all })).reduce(plus, { items: 0, bytes: 0 });
}

/** Avant d'écrire : ce qui ne tiendrait pas ne s'écrit pas. `replacedId` : la ligne que celle-ci remplace. */
export async function requireRoom(prisma: KernelPrisma, rooms: readonly KernelRoom[], bytes: number, replacedId?: string): Promise<void> {
  const others = replacedId ? [{ NOT: { id: replacedId } }] : [];
  const used = await Promise.all(rooms.map(({ where }) => usedSpace(prisma, where, ...others)));
  const full = rooms.find(({ limit }, n) => !holds(limit, plus(used[n]!, line(bytes))));
  if (full) throw await full.full();
}

// ── La décision ──────────────────────────────────────────────────────────────

type Verdict = 'admitted' | 'waiting' | 'refused';

async function verdictOf(prisma: KernelPrisma, { where, limit }: KernelRoom, id: string): Promise<Verdict> {
  if (holds(limit, await usedSpace(prisma, where))) return 'admitted';
  // Dans cet ordre : une ligne admise entre les deux lectures manque au compte, et fait attendre un tour au lieu de refuser.
  const admitted = await usedSpace(prisma, where, ADMITTED);
  const waiting = await prisma.kernelItem.findMany({ where: { AND: [where, WAITING] }, orderBy: { id: 'asc' }, select: { id: true, cipherSize: true } });
  const mine = waiting.find((other) => other.id === id);
  // Un autre appel a déjà décidé de cette ligne : l'écriture de l'admission le dira.
  if (!mine) return 'admitted';
  const before = waiting.filter((other) => other.id < id).reduce((used, { cipherSize }) => {
    const next = plus(used, line(cipherSize));
    return holds(limit, next) ? next : used;
  }, admitted);
  return holds(limit, plus(before, line(mine.cipherSize))) ? 'waiting' : 'refused';
}

const TURN_MS = 50;
/** Trois secondes : la requête qu'on attend a pu s'arrêter avant de décider. */
const TURNS = 60;

async function untilDecided(prisma: KernelPrisma, id: string, rooms: () => Promise<readonly KernelRoom[]>, turn = 1): Promise<void> {
  const asked = await rooms();
  const verdicts = await Promise.all(asked.map((room) => verdictOf(prisma, room, id)));
  const full = asked.find((_, n) => verdicts[n] === 'refused') ?? (turn >= TURNS ? asked.find((_, n) => verdicts[n] === 'waiting') : undefined);
  if (full) throw await full.full();
  if (!verdicts.includes('waiting')) return;
  await new Promise((resolve) => setTimeout(resolve, TURN_MS));
  return untilDecided(prisma, id, rooms, turn + 1);
}

type Admission = {
  /** L'empreinte que porte la ligne admise ; nulle pour un ajout avec code. */
  readonly tokenHash: string | null;
  /** Relu à chaque tour, APRÈS l'écriture : l'appelant y relit aussi si le coffre accepte encore cette ligne. */
  readonly rooms: () => Promise<readonly KernelRoom[]>;
  readonly withdraw: () => Promise<unknown>;
};

/** Admet la ligne en attente que l'appelant vient d'écrire ; sinon la retire et refuse. `null` : un autre appel en a décidé, il faut relire. */
export async function admitItem(prisma: KernelPrisma, item: KernelItem, { tokenHash, rooms, withdraw }: Admission): Promise<KernelItem | null> {
  try {
    await untilDecided(prisma, item.id, rooms);
    const admitted = await settledWrite(prisma, (tx) => tx.kernelItem.updateMany({
      where: { id: item.id, state: 'PENDING', depositTokenHash: item.depositTokenHash },
      data: { depositTokenHash: tokenHash },
    }));
    return admitted === 1 ? { ...item, depositTokenHash: tokenHash } : null;
  } catch (refusal) {
    await withdraw();
    throw refusal;
  }
}

/** Efface une ligne que l'appelant a ÉCRITE. Son jeton ne se compare pas : un autre appel au même sceau a pu le renouveler. */
export async function withdrawItem(prisma: KernelPrisma, item: Pick<KernelItem, 'id' | 'storageKey' | 'partCount'>, removeFiles: (keys: readonly string[]) => Promise<void>): Promise<void> {
  const withdrawn = await settledWrite(prisma, (tx) => tx.kernelItem.deleteMany({ where: { id: item.id, state: 'PENDING' } }));
  if (withdrawn === 1) await removeFiles(kernelPartKeys(item));
}
