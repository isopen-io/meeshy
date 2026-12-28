/**
 * La place d'un coffre, exacte sous des créations simultanées (#25158).
 *
 * On écrit sa ligne EN ATTENTE, puis on COMPTE : elle n'est admise que si tout ce
 * qui est écrit tient, elle comprise. La dernière admise a donc vu toutes les
 * autres. Un compte AVANT d'écrire (`requireRoom`) épargne une écriture ou un
 * jeton, il ne décide rien. Rien n'écrit le coffre : créer ne gêne pas son
 * ouverture.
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
import { settledWrite, unset, type KernelPrisma, type KernelTx } from './kernel-writes';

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

/** Un seul groupe : ranger les lignes par palier coûterait quatre fois plus à la base (#26563). */
async function usedSpace(prisma: KernelPrisma, ...where: Prisma.KernelItemWhereInput[]): Promise<Space> {
  const { _count, _sum } = await prisma.kernelItem.aggregate({ where: { AND: where }, _count: { _all: true }, _sum: { cipherSize: true } });
  return { items: _count._all, bytes: _sum.cipherSize ?? 0 };
}

/** Une ligne remplacée cède sa place : elle ne compte pas contre celle qui la prend. */
const allBut = (replacedId?: string): Prisma.KernelItemWhereInput[] => (replacedId ? [{ NOT: { id: replacedId } }] : []);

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
  const tooSmall = async (among: readonly KernelRoom[], only: Prisma.KernelItemWhereInput) => {
    const used = await Promise.all(among.map(({ where }) => usedSpace(prisma, where, ...allBut(replacedId), only)));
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
/** Une ligne écrite, et celle qui lui cédera sa place. */
type Candidate = { readonly id: string; readonly replacedId?: string };

async function verdictOf(prisma: KernelPrisma, room: KernelRoom, { id, replacedId }: Candidate): Promise<Verdict> {
  const { limit } = room;
  const where = { AND: [room.where, ...allBut(replacedId)] };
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
async function untilDecided(prisma: KernelPrisma, candidate: Candidate, rooms: () => Promise<readonly KernelRoom[]>, turn = 1): Promise<boolean> {
  const asked = await rooms();
  const verdicts = await Promise.all(asked.map((room) => verdictOf(prisma, room, candidate)));
  const full = asked.find((_, n) => verdicts[n] === 'refused');
  if (full) throw await full.full();
  if (verdicts.includes('behind')) return false;
  if (!verdicts.includes('waiting')) return true;
  if (turn >= TURNS) throw kernelRetryLater();
  await pause(turn);
  return untilDecided(prisma, candidate, rooms, turn + 1);
}

export type RemoveFiles = (keys: readonly string[]) => Promise<void>;

/** Le dépôt en cours que la ligne admise remplace, tel qu'il a été LU ; `sameLease` : seulement si son jeton n'a pas été renouvelé depuis. */
export type Replaced = { readonly item: KernelItem; readonly sameLease?: boolean; readonly removeFiles: RemoveFiles };

type Admission = {
  /** L'empreinte que porte la ligne admise ; nulle pour un ajout avec code. */
  readonly tokenHash: string | null;
  /** Relu à chaque tour, APRÈS l'écriture : l'appelant y relit aussi si le coffre accepte encore cette ligne. */
  readonly rooms: () => Promise<readonly KernelRoom[]>;
  readonly withdraw: () => Promise<unknown>;
  readonly replaced?: Replaced;
};

/** Tant que l'élément qu'elle remplace garde le sien, une ligne porte un identifiant qu'aucun appareil ne peut demander. */
export const provisionalItemId = (id: string): string => `attente:${id}`;

/** L'admission est UNE écriture : la ligne remplacée s'efface dans celle qui admet la nouvelle, ou aucune des deux ne change. */
const admission = (item: KernelItem, tokenHash: string | null, replaced?: Replaced) => async (tx: KernelTx): Promise<{ count: number }> => {
  if (isAbandonedWait(item)) throw kernelRetryLater();
  const mine = { id: item.id, state: 'PENDING', depositTokenHash: item.depositTokenHash };
  if (!replaced) return tx.kernelItem.updateMany({ where: mine, data: { depositTokenHash: tokenHash } });
  // Lue d'abord : disparue, rien ne s'efface à sa place.
  if (!(await tx.kernelItem.findFirst({ where: mine, select: { id: true } }))) return { count: 0 };
  const { item: { id, vaultId, clientItemId, depositSeal, depositTokenHash, depositExpiresAt }, sameLease } = replaced;
  const gone = await tx.kernelItem.deleteMany({ where: { id, vaultId, state: 'PENDING', depositSeal, ...(sameLease ? { depositTokenHash, depositExpiresAt } : {}) } });
  return gone.count === 1 ? tx.kernelItem.updateMany({ where: mine, data: { depositTokenHash: tokenHash, clientItemId } }) : gone;
};

/**
 * Admet la ligne en attente que l'appelant vient d'écrire ; sinon la retire et
 * refuse. `null` : devancée et retirée, ou décidée par un autre appel ; il faut
 * relire, et redemander. Un retrait qui échoue va au journal du serveur : le refus
 * rendu est toujours celui d'origine.
 */
export async function admitItem(prisma: KernelPrisma, item: KernelItem, { tokenHash, rooms, withdraw, replaced }: Admission): Promise<KernelItem | null> {
  const logged = (what: string, itemId: string) => (error: unknown) => logger.error(what, loggablePrismaError(error), { itemId });
  // Restée malgré tout, la ligne n'ouvre rien, cesse bientôt de compter, et le balayage l'efface.
  const giveUp = () => withdraw().catch(logged('kernel item not withdrawn', item.id));
  try {
    const fits = await untilDecided(prisma, { id: item.id, replacedId: replaced?.item.id }, rooms);
    const admitted = fits && (await settledWrite(prisma, admission(item, tokenHash, replaced))) === 1;
    // Tenant et pourtant non admise, elle a été décidée par un autre appel, donc elle est à lui ; une remplaçante n'est connue que d'ici.
    if (!fits || (!admitted && replaced)) await giveUp();
    if (!admitted) return null;
  } catch (refusal) {
    await giveUp();
    throw refusal;
  }
  if (!replaced) return { ...item, depositTokenHash: tokenHash };
  await replaced.removeFiles(kernelPartKeys(replaced.item)).catch(logged('kernel parts of a replaced item not removed', replaced.item.id));
  return { ...item, clientItemId: replaced.item.clientItemId, depositTokenHash: tokenHash };
}

/**
 * Efface une ligne que l'appelant a ÉCRITE, tant qu'elle ATTEND : admise par un
 * autre appel, elle est à lui. Son jeton ne se compare pas : un autre appel au
 * même sceau a pu le renouveler, et redemandera.
 */
export async function withdrawItem(prisma: KernelPrisma, item: Pick<KernelItem, 'id' | 'storageKey' | 'partCount'>, removeFiles: RemoveFiles): Promise<void> {
  const withdrawn = await settledWrite(prisma, (tx) => tx.kernelItem.deleteMany({ where: { id: item.id, ...WAITING } }));
  if (withdrawn === 1) await removeFiles(kernelPartKeys(item));
}
