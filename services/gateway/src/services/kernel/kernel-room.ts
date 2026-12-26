/**
 * La place d'un coffre, exacte sous des créations simultanées (#25158).
 *
 * On compte, on écrit sa ligne EN ATTENTE, puis on RECOMPTE : elle n'est admise
 * que si tout ce qui est écrit tient, elle comprise. La dernière admise a donc vu
 * toutes les autres. Rien n'écrit le coffre : créer ne gêne pas son ouverture.
 *
 * Seul ce qui est ADMIS fait refuser. Entre lignes en attente, l'ordre des
 * identifiants départage, le même pour toutes les requêtes : celle qu'il garde
 * attend que les suivantes se retirent, ou soient admises ; une ligne devancée se
 * retire et redemande. Une place libre trouve donc preneur, quelles que soient
 * les tailles.
 *
 * L'attente se lit sur la ligne : l'empreinte de son jeton est préfixée et datée,
 * et n'ouvre rien tant que la place n'est pas confirmée. Une demande arrêtée en
 * chemin laisse sa ligne : passé le temps d'une décision, elle ne s'admet plus,
 * puis elle ne compte plus.
 */
import type { KernelItem, Prisma } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { loggablePrismaError } from '../../utils/prisma-error-log';
import { kernelPartKeys } from './kernel-erase';
import { kernelRetryLater } from './kernel-errors';
import { settledWrite, unset, type KernelPrisma } from './kernel-writes';

const logger = enhancedLogger.child({ module: 'Kernel' });

type Space = { readonly items: number; readonly bytes: number };

/** Un plafond : les lignes qu'il compte, ce qu'elles peuvent occuper, et le refus quand il est atteint. */
export type KernelRoom = {
  readonly where: Prisma.KernelItemWhereInput;
  readonly limit: Space;
  readonly full: () => Promise<Error>;
};

// ── L'attente ────────────────────────────────────────────────────────────────

/** Une ligne gardée n'attend plus rien, quoi que porte son empreinte : une passerelle d'avant l'attente l'a validée sans l'effacer. */
const WAITING = { state: 'PENDING', depositTokenHash: { startsWith: 'attente:' } };
const AWAITING = WAITING.depositTokenHash.startsWith;

/** `hash` : l'empreinte du jeton que la ligne portera, ou son identifiant. `since` : le début de l'attente. */
export const awaitingHash = (hash: string, since = Date.now()): string => `${AWAITING}${since}:${hash}`;
type Waiter = Pick<KernelItem, 'state' | 'depositTokenHash'>;
export const isAwaitingRoom = ({ state, depositTokenHash }: Waiter): boolean => state === 'PENDING' && Boolean(depositTokenHash?.startsWith(AWAITING));

/** Une ligne s'admet dans ce délai, ou plus jamais : une décision prend trois secondes, sa transaction cinq au plus. */
const DECIDED_WITHIN_MS = 10_000;
/** Les autres la comptent plus longtemps : une admission commencée à temps doit pouvoir finir, d'une horloge à l'autre. */
const COUNTED_FOR_MS = 20_000;

/** Elle attend depuis si longtemps que plus personne ne l'admettra. */
export const isAbandonedWait = (item: Waiter): boolean =>
  isAwaitingRoom(item) && !(Date.now() - Number(item.depositTokenHash!.slice(AWAITING.length).split(':')[0]) < DECIDED_WITHIN_MS);

const ADMITTED = { OR: [unset('depositTokenHash'), { NOT: WAITING }] };
const stillWaiting = () => ({ ...WAITING, depositTokenHash: { ...WAITING.depositTokenHash, gte: `${AWAITING}${Date.now() - COUNTED_FOR_MS}` } });
/** Ce qui prend une place : l'admis, et l'attente que quelqu'un peut encore décider. */
const counted = () => ({ OR: [...ADMITTED.OR, stillWaiting()] });

// ── Le compte ────────────────────────────────────────────────────────────────

const plus = (a: Space, b: Space): Space => ({ items: a.items + b.items, bytes: a.bytes + b.bytes });
const line = (bytes: number): Space => ({ items: 1, bytes });
const holds = (limit: Space, used: Space): boolean => used.items <= limit.items && used.bytes <= limit.bytes;

/** Un compte de lignes par palier, plutôt qu'une somme : elle dépasserait un entier de 32 bits. */
async function usedSpace(prisma: KernelPrisma, ...where: Prisma.KernelItemWhereInput[]): Promise<Space> {
  const buckets = await prisma.kernelItem.groupBy({ by: ['cipherSize'], where: { AND: where }, _count: { _all: true } });
  return buckets.map(({ cipherSize, _count }) => ({ items: _count._all, bytes: cipherSize * _count._all })).reduce(plus, { items: 0, bytes: 0 });
}

/** Trois secondes d'attente au plus : la requête qu'on attend a pu s'arrêter avant de décider. */
const TURNS = 11;
/** De plus en plus espacées : des dizaines de demandes qui relisent sans pause ralentiraient celles qui décident. */
const pause = (turn: number) => new Promise((resolve) => setTimeout(resolve, Math.min(50 * 2 ** (turn - 1), 400)));

/**
 * Avant d'écrire : ce qui ne tiendrait pas ne s'écrit pas. Quand seules des lignes
 * en attente prennent la place, on attend qu'elles soient décidées ; si cela dure,
 * l'appelant redemandera, car le coffre n'est pas plein.
 * `replacedId` : la ligne que celle-ci remplace.
 */
export async function requireRoom(prisma: KernelPrisma, rooms: readonly KernelRoom[], bytes: number, replacedId?: string, turn = 1): Promise<void> {
  const others = replacedId ? [{ NOT: { id: replacedId } }] : [];
  const tooSmall = async (among: readonly KernelRoom[], only: Prisma.KernelItemWhereInput) => {
    const used = await Promise.all(among.map(({ where }) => usedSpace(prisma, where, ...others, only)));
    return among.filter(({ limit }, n) => !holds(limit, plus(used[n]!, line(bytes))));
  };
  const taken = await tooSmall(rooms, counted());
  if (taken.length === 0) return;
  const [full] = await tooSmall(taken, ADMITTED);
  if (full) throw await full.full();
  if (turn >= TURNS) throw kernelRetryLater();
  await pause(turn);
  return requireRoom(prisma, rooms, bytes, replacedId, turn + 1);
}

// ── La décision ──────────────────────────────────────────────────────────────

/** `behind` : elle tiendrait avec ce qui est admis, pas derrière celles qui attendent avant elle. */
type Verdict = 'admitted' | 'waiting' | 'behind' | 'refused';

async function verdictOf(prisma: KernelPrisma, { where, limit }: KernelRoom, id: string): Promise<Verdict> {
  if (holds(limit, await usedSpace(prisma, where, counted()))) return 'admitted';
  // Dans cet ordre : une ligne admise entre les deux lectures manque au compte, et fait attendre un tour au lieu de refuser.
  const admitted = await usedSpace(prisma, where, ADMITTED);
  const waiting = await prisma.kernelItem.findMany({ where: { AND: [where, stillWaiting()] }, orderBy: { id: 'asc' }, select: { id: true, cipherSize: true } });
  const mine = waiting.find((other) => other.id === id);
  // Un autre appel a déjà décidé de cette ligne : l'écriture de l'admission le dira.
  if (!mine) return 'admitted';
  if (!holds(limit, plus(admitted, line(mine.cipherSize)))) return 'refused';
  const before = waiting.filter((other) => other.id < id).reduce((used, { cipherSize }) => {
    const next = plus(used, line(cipherSize));
    return holds(limit, next) ? next : used;
  }, admitted);
  return holds(limit, plus(before, line(mine.cipherSize))) ? 'waiting' : 'behind';
}

/** Vrai : elle tient. Faux : devancée, elle se retire et redemande. */
async function untilDecided(prisma: KernelPrisma, id: string, rooms: () => Promise<readonly KernelRoom[]>, turn = 1): Promise<boolean> {
  const asked = await rooms();
  const verdicts = await Promise.all(asked.map((room) => verdictOf(prisma, room, id)));
  const full = asked.find((_, n) => verdicts[n] === 'refused');
  if (full) throw await full.full();
  if (verdicts.includes('behind')) return false;
  if (!verdicts.includes('waiting')) return true;
  if (turn >= TURNS) throw kernelRetryLater();
  await pause(turn);
  return untilDecided(prisma, id, rooms, turn + 1);
}

type Admission = {
  /** L'empreinte que porte la ligne admise ; nulle pour un ajout avec code. */
  readonly tokenHash: string | null;
  /** Relu à chaque tour, APRÈS l'écriture : l'appelant y relit aussi si le coffre accepte encore cette ligne. */
  readonly rooms: () => Promise<readonly KernelRoom[]>;
  readonly withdraw: () => Promise<unknown>;
};

/**
 * Admet la ligne en attente que l'appelant vient d'écrire ; sinon la retire et
 * refuse. `null` : devancée et retirée, ou décidée par un autre appel ; il faut
 * relire, et redemander. Un retrait qui échoue va au journal du serveur : le refus
 * rendu est toujours celui d'origine.
 */
export async function admitItem(prisma: KernelPrisma, item: KernelItem, { tokenHash, rooms, withdraw }: Admission): Promise<KernelItem | null> {
  // Restée malgré tout, la ligne n'ouvre rien, cesse bientôt de compter, et le balayage l'efface.
  const giveUp = () => withdraw().catch((error: unknown) => logger.error('kernel item not withdrawn', loggablePrismaError(error), { itemId: item.id }));
  try {
    if (!(await untilDecided(prisma, item.id, rooms))) {
      await giveUp();
      return null;
    }
    const admitted = await settledWrite(prisma, async (tx) => {
      if (isAbandonedWait(item)) throw kernelRetryLater();
      return tx.kernelItem.updateMany({
        where: { id: item.id, state: 'PENDING', depositTokenHash: item.depositTokenHash },
        data: { depositTokenHash: tokenHash },
      });
    });
    return admitted === 1 ? { ...item, depositTokenHash: tokenHash } : null;
  } catch (refusal) {
    await giveUp();
    throw refusal;
  }
}

/**
 * Efface une ligne que l'appelant a ÉCRITE, tant qu'elle ATTEND : admise par un
 * autre appel, elle est à lui. Son jeton ne se compare pas : un autre appel au
 * même sceau a pu le renouveler, et redemandera.
 */
export async function withdrawItem(prisma: KernelPrisma, item: Pick<KernelItem, 'id' | 'storageKey' | 'partCount'>, removeFiles: (keys: readonly string[]) => Promise<void>): Promise<void> {
  const withdrawn = await settledWrite(prisma, (tx) => tx.kernelItem.deleteMany({ where: { id: item.id, ...WAITING } }));
  if (withdrawn === 1) await removeFiles(kernelPartKeys(item));
}
