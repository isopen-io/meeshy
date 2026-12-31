/**
 * CHERCHER DANS LES MESSAGES CHIFFRÉS AU REPOS (#14367, #26229).
 *
 * Un message `server` ou `hybrid` range son texte et ses traductions chiffrés :
 * la base ne sait pas y chercher un mot. La passerelle, qui les ouvre déjà pour
 * les servir, les ouvre aussi pour chercher — en mémoire, le temps de la
 * requête. Ni le clair, ni un index qui en dériverait ne se range : une copie
 * de la base ne doit pas répondre à « ce mot a-t-il été écrit ? ».
 *
 * Le balayage lit du plus récent au plus ancien, par lots, et s'arrête au
 * premier des trois : la page est pleine, tout est lu, {@link AT_REST_SCAN_LIMIT}
 * messages sont ouverts. Arrêté avant la fin, il dit OÙ (`stoppedAt`) : la page
 * ne sert rien de plus ancien, et la suivante reprend là.
 *
 * Une page VIDE ne s'arrête pas là : les clients livrés affichent « aucun
 * résultat » sans demander la suite. Le balayage continue jusqu'au premier
 * résultat, {@link AT_REST_EMPTY_SCAN_LIMIT} messages au plus.
 *
 * Il ne décide d'aucun droit : `where` porte la portée du lecteur (membre,
 * plancher, masquage, curseur), et `read` relit ce qui répond par la requête
 * gardée de l'appelant, loi de sortie comprise.
 */
import { setImmediate as nextTurn } from 'node:timers/promises';
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { keysetBeforeClause, type CursorData } from '../../utils/keyset-cursor';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { gatewayKeyring } from './atRestTranslationSource';
import { nativeFilterOf, type NativeFilter } from './nativeMessageFilter';
import { AT_REST_MESSAGE_SELECT, isSealedAtRest, isServerAtRestMode, revealAtRest, ServerAtRestUnreadableError, type AtRestKeyring, type AtRestReadableRow } from './serverAtRest';

const logger = enhancedLogger.child({ module: 'atRestSearch' });

/** Messages ouverts par requête, au plus. */
export const AT_REST_SCAN_LIMIT = 2000;

/** Messages ouverts, au plus, tant que la page est VIDE : un client livré ne demande pas la suite d'une page sans résultat. */
export const AT_REST_EMPTY_SCAN_LIMIT = 10_000;

/** Le premier lot suffit souvent à une page ; les suivants, plus grands, épargnent des allers-retours. */
const FIRST_LOT = 500;
const NEXT_LOT = 1500;
/** Messages ouverts d'affilée : entre deux, la passerelle répond aux autres. */
const OPENED_TOGETHER = 250;
/** Identifiants relus à la fois : au-delà, une liste `in` coûte comme son carré. */
const READ_TOGETHER = 100;

export const AT_REST_MODES = ['server', 'hybrid'];

/** Ce que la base ne peut pas chercher elle-même : un texte scellé, ou des traductions qui peuvent l'être. */
const SEARCHED_BY_OPENING: Prisma.MessageWhereInput = {
  encryptionMode: { in: AT_REST_MODES },
  OR: [{ isEncrypted: true }, { translations: { not: { equals: null } } }],
};

const SEALED_TEXT: Prisma.MessageWhereInput = { encryptionMode: { in: AT_REST_MODES }, isEncrypted: true };

const TEXT_SELECT = { id: true, createdAt: true, content: true, ...AT_REST_MESSAGE_SELECT } as const;

const SEALED_FIELDS = ['text', 'content', 'isEncrypted', 'encryptionKeyId', 'encryptionIv', 'encryptionAuthTag'] as const;

/** Une traduction réduite à ce qui l'ouvre et se compare : son modèle, son score et ses dates ne se cherchent pas. */
const SEARCHED_TRANSLATIONS: NativeFilter = {
  $cond: [
    { $eq: [{ $type: '$translations' }, 'object'] },
    { $arrayToObject: { $map: { input: { $objectToArray: '$translations' }, in: {
      k: '$$this.k',
      v: { $cond: [{ $eq: [{ $type: '$$this.v' }, 'object'] }, Object.fromEntries(SEALED_FIELDS.map((field) => [field, `$$this.v.${field}`])), '$$this.v'] },
    } } } },
    '$translations',
  ],
};

const SEARCHED_TEXT: NativeFilter = {
  createdAt: 1, content: 1, conversationId: 1, isEncrypted: 1, encryptionMode: 1, encryptedContent: 1,
  encryptionMetadata: Object.fromEntries(['keyId', 'iv', 'authTag', 'aad'].map((field) => [field, `$encryptionMetadata.${field}`])),
};

type RawOpened = Omit<OpenedMessage, 'id' | 'createdAt' | 'conversationId'> & {
  readonly _id: { readonly $oid: string }; readonly createdAt: { readonly $date: string }; readonly conversationId: { readonly $oid: string };
};

type Placed = { readonly id: string; readonly createdAt: Date };

export type OpenedMessage = Placed & AtRestReadableRow;

export type AtRestScan<T> = {
  readonly found: readonly T[];
  /** Le dernier message lu quand il en reste à lire ; `null` : tout a été lu. */
  readonly stoppedAt: CursorData | null;
  readonly scanned: number;
};

const placeOf = ({ createdAt, id }: Placed): CursorData => ({ createdAt: createdAt.toISOString(), id });

/** Le trousseau d'UNE recherche : une clé refusée l'est une fois, pas à chacun de ses messages. */
export function searchKeyring(prisma: PrismaClient, keyring: AtRestKeyring = gatewayKeyring(prisma)): AtRestKeyring {
  const refused = new Map<string, ServerAtRestUnreadableError>();
  return {
    openAtRest: async (envelope, conversationId) => {
      const name = `${conversationId}:${envelope.keyId}`;
      const refusal = refused.get(name);
      if (refusal) throw refusal;
      try {
        return await keyring.openAtRest(envelope, conversationId);
      } catch (error) {
        if (error instanceof ServerAtRestUnreadableError && error.reason === 'data-key-unavailable') refused.set(name, error);
        throw error;
      }
    },
  };
}

const IGNORED = (): void => {};

/**
 * Ouvre des messages pour y chercher. Le premier message scellé de chaque
 * conversation passe devant : sa clé est alors dans le coffre pour les autres.
 * Une ligne qu'aucune clé n'ouvre ressort vide et marquée chiffrée.
 */
export async function openForSearch<T extends AtRestReadableRow>(rows: readonly T[], keyring: AtRestKeyring): Promise<T[]> {
  const first = new Map(rows.filter(isSealedAtRest).reverse().map((row) => [row.conversationId, row]));
  await Promise.all([...first.values()].map((row) => revealAtRest(row, keyring, IGNORED)));

  const unreadable: string[] = [];
  const opened = await Promise.all(rows.map((row) => revealAtRest(row, keyring, ({ conversationId }) => { unreadable.push(String(conversationId)); })));
  if (unreadable.length > 0) {
    logger.warn('messages chiffrés au repos laissés hors de la recherche : aucune clé ne les ouvre', {
      messages: unreadable.length, conversationIds: [...new Set(unreadable)].slice(0, 5),
    });
  }
  return opened;
}

/** Un lot, du plus récent au plus ancien. Par Prisma quand la portée ne se dit pas en langage MongoDB (l'index des médias). */
async function readLot(
  prisma: Pick<PrismaClient, 'message'>,
  { where, also, translationsToo, take }: { readonly where: Prisma.MessageWhereInput; readonly also: NativeFilter; readonly translationsToo: boolean; readonly take: number },
): Promise<readonly OpenedMessage[]> {
  const native = nativeFilterOf(where);
  if (native === null) {
    return (await prisma.message.findMany({
      where, select: { ...TEXT_SELECT, translations: translationsToo }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take,
    })) as unknown as OpenedMessage[];
  }
  const rows = (await prisma.message.aggregateRaw({
    pipeline: [
      { $match: { $and: [native, also] } },
      { $sort: { createdAt: -1, _id: -1 } },
      { $limit: take },
      { $project: { ...SEARCHED_TEXT, ...(translationsToo ? { translations: SEARCHED_TRANSLATIONS } : {}) } },
    ],
  })) as unknown as readonly RawOpened[];
  return rows.map(({ _id, createdAt, conversationId, ...row }) => ({ ...row, id: _id.$oid, createdAt: new Date(createdAt.$date), conversationId: conversationId.$oid }));
}

export type AtRestScanParams<T extends Placed> = {
  /** La portée du lecteur : tout ce que ce `where` laisse passer peut être ouvert. */
  readonly where: Prisma.MessageWhereInput;
  /** Ce que Prisma ne sait pas dire de cette portée, en langage MongoDB : il ne fait que la restreindre. */
  readonly also?: NativeFilter;
  readonly keyring: AtRestKeyring;
  readonly answers: (message: OpenedMessage) => boolean;
  /** Relit, du plus récent au plus ancien, ceux de ces messages que le lecteur peut trouver. */
  readonly read: (ids: readonly string[]) => Promise<readonly T[]>;
  readonly wanted: number;
  readonly budget?: number;
  /** Le plafond tant que rien ne répond. */
  readonly emptyBudget?: number;
  /** La page a-t-elle déjà, hors de ce balayage, un résultat à cet endroit ou plus récent ? */
  readonly answeredDownTo?: (reached: CursorData) => Promise<boolean>;
  /** Demandé une fois, avant de dépasser `budget`. */
  readonly mayGoLong?: () => Promise<boolean>;
  /** Faux : seul le texte compte, les traductions ne sont ni lues ni ouvertes. */
  readonly translationsToo?: boolean;
  /**
   * L'instant sous lequel l'appelant n'a pas besoin de lire, dès qu'il le sait.
   * Le premier lot part sans l'attendre et se coupe après : lui se lit toujours,
   * et ce qui en reste est ce qu'une lecture bornée aurait rendu.
   */
  readonly downTo?: Promise<Date | null>;
  /** Faux : le premier lot attend `downTo`. Sans borne, une portée où rien n'est scellé se parcourt en entier pour rien. */
  readonly ahead?: boolean;
  /** Demandé avant d'ouvrir chaque lot ; faux : la recherche n'en rend aucun. */
  readonly mayOpen?: () => Promise<boolean>;
};

export async function scanAtRest<T extends Placed>(
  prisma: Pick<PrismaClient, 'message'>,
  {
    where, also = {}, keyring, answers, read, wanted, budget = AT_REST_SCAN_LIMIT, emptyBudget = AT_REST_EMPTY_SCAN_LIMIT,
    answeredDownTo = async () => false, mayGoLong = async () => true, translationsToo = true, downTo = Promise.resolve(null), ahead = true, mayOpen = async () => true,
  }: AtRestScanParams<T>,
): Promise<AtRestScan<T>> {
  const readable = async (ids: readonly string[], found: readonly T[]): Promise<readonly T[]> =>
    ids.length === 0 || found.length > wanted
      ? found
      : readable(ids.slice(READ_TOGETHER), [...found, ...(await read(ids.slice(0, READ_TOGETHER)))]);

  const goesOn = async (reached: CursorData, found: readonly T[], before: number, scanned: number): Promise<boolean> =>
    found.length === 0 && scanned < emptyBudget && !(await answeredDownTo(reached)) && (before >= budget || (await mayGoLong()));

  const answeringOf = async (rows: readonly OpenedMessage[], found: readonly string[] = []): Promise<readonly string[]> => {
    if (rows.length === 0) return found;
    const opened = await openForSearch(rows.slice(0, OPENED_TOGETHER), keyring);
    const answering = [...found, ...opened.filter(answers).map(({ id }) => id)];
    await nextTurn();
    return answeringOf(rows.slice(OPENED_TOGETHER), answering);
  };

  const from = async (cursor: CursorData | null, gathered: readonly T[], before: number): Promise<AtRestScan<T>> => {
    const take = Math.min(cursor === null ? FIRST_LOT : NEXT_LOT, (before < budget ? budget : emptyBudget) - before);
    const known = cursor === null && ahead ? null : await downTo;
    const [lot, floor] = await Promise.all([
      readLot(prisma, {
        where: { AND: [where, translationsToo ? SEARCHED_BY_OPENING : SEALED_TEXT, ...(cursor ? [keysetBeforeClause(cursor)] : []), ...(known ? [{ createdAt: { gte: known } }] : [])] },
        also, translationsToo, take,
      }),
      downTo,
    ]);
    const rows = floor ? lot.filter(({ createdAt }) => createdAt >= floor) : lot;
    const atRest = rows.filter((row) => isServerAtRestMode(row.encryptionMode));
    if (atRest.length > 0 && !(await mayOpen())) return { found: [], stoppedAt: null, scanned: rows.length };
    const found = await readable(await answeringOf(atRest), gathered);
    const scanned = before + rows.length;

    if (found.length > wanted) {
      const kept = found.slice(0, wanted);
      return { found: kept, stoppedAt: placeOf(kept[kept.length - 1]), scanned };
    }
    if (rows.length < take) return { found, stoppedAt: null, scanned };
    const last = placeOf(rows[rows.length - 1]);
    const ends = found.length === wanted || (scanned >= budget && !(await goesOn(last, found, before, scanned)));
    return ends ? { found, stoppedAt: last, scanned } : from(last, found, scanned);
  };

  return from(null, [], 0);
}
