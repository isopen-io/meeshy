/**
 * LES MESSAGES QU'UNE RECHERCHE DÉSIGNE EN LANGAGE MONGODB (#26911).
 *
 * Une recherche lit deux fois : la base désigne des identifiants, puis Prisma les
 * relit sous la requête gardée de l'appelant, seule autorité sur ce que le
 * lecteur reçoit. Rien de ce module n'est servi.
 *
 * Les pièces d'un message se cherchent à partir des messages du lecteur, en une
 * jointure par mois (`carriedBy`). Écrite en `attachments: { some }`, la même
 * condition joignait les pièces de CHAQUE message lisible, une à une, avant
 * toute limite : 760 ms sur 3 346 messages, contre 31.
 *
 * La loi de sortie y est complète, bits compris : un message protégé n'est pas
 * désigné, donc il ne coûte aucune lecture, quoi que dise son texte.
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import type { CursorData } from '../../utils/keyset-cursor';
import { literal } from '../../utils/prisma-literal-text';
import { readByIds } from '../../utils/read-by-ids';
import { AT_REST_MODES } from './atRestSearch';
import { carriedBy, mongoDate, oid, type RawId } from './carriedByMessages';
import { nativeFilterOf, type NativeFilter } from './nativeMessageFilter';
import { VANISHING_BITS } from './searchExitLaw';

type Reads = Pick<PrismaClient, 'message' | 'messageAttachment'>;

export type Placed = { readonly id: string; readonly createdAt: Date };

type RawPlace = RawId & { readonly createdAt: { readonly $date: string } };

const NEWEST_FIRST_RAW = { createdAt: -1, _id: -1 } as const;

const placed = <Row extends RawPlace>(row: Row): Placed => ({ id: row._id.$oid, createdAt: new Date(row.createdAt.$date) });

const before = ({ createdAt, id }: CursorData): NativeFilter => {
  const at = mongoDate(new Date(createdAt));
  return { $or: [{ createdAt: { $lt: at } }, { createdAt: at, _id: { $lt: oid(id) } }] };
};

const WITHOUT_FLAME: NativeFilter = { effectFlags: { $not: { $bitsAnySet: VANISHING_BITS } } };
const WITHOUT_BLUR: NativeFilter = { isBlurred: { $ne: true }, effectFlags: { $not: { $bitsAnySet: MESSAGE_EFFECT_FLAGS.BLURRED } } };

type Unveiled = { readonly blurred?: boolean };

/**
 * Ce que Prisma ne sait pas dire de la loi de sortie : les bits, et les floutés
 * d'un client qui ne sait pas les voiler, puisqu'il ne les recevra pas.
 */
export const discoverableBits = ({ blurred = true }: Unveiled = {}): NativeFilter => ({ $and: [WITHOUT_FLAME, ...(blurred ? [] : [WITHOUT_BLUR])] });

/** La portée d'une recherche, prête à désigner. `where` porte déjà les droits du lecteur. */
export function searchedScope(where: Prisma.MessageWhereInput, unveiled?: Unveiled): NativeFilter {
  const native = nativeFilterOf(where);
  if (native === null) throw new Error('portée de recherche intraduisible : `nativeFilterOf` ne connaît pas une de ses clauses');
  return { $and: [native, discoverableBits(unveiled)] };
}

/** Le motif d'un terme en minuscules. « İ » s'y écrit sur deux signes, que MongoDB ne rapproche pas du premier. */
const patternOf = (term: string): string => literal(term).replace(/i\u0307/g, '(?:i\u0307|\u0130)');

const carries = (term: string): NativeFilter => ({ $regex: patternOf(term), $options: 'i' });

/** Les messages de cette portée qui portent une pièce répondant à `piece`. */
async function carriersOf(prisma: Reads, scope: NativeFilter, piece: NativeFilter): Promise<string[]> {
  const rows = (await prisma.message.aggregateRaw({
    pipeline: [{ $match: scope }, ...carriedBy('MessageAttachment', [{ $match: piece }, { $project: { messageId: 1 } }])],
  })) as unknown as ReadonlyArray<{ readonly messageId: { readonly $oid: string } }>;
  return [...new Set(rows.map(({ messageId }) => messageId.$oid))];
}

/** Les plus récents d'abord, strictement après `after`, au plus `take`. */
async function newest<Row extends RawPlace>(prisma: Reads, filter: NativeFilter, { after, take, project = {} }: {
  readonly after: CursorData | null; readonly take: number; readonly project?: NativeFilter;
}): Promise<readonly Row[]> {
  return (await prisma.message.aggregateRaw({
    pipeline: [{ $match: after ? { $and: [filter, before(after)] } : filter }, { $sort: NEWEST_FIRST_RAW }, { $limit: take }, { $project: { createdAt: 1, ...project } }],
  })) as unknown as readonly Row[];
}

const READ_BY_THE_SERVER: NativeFilter = { encryptionMode: { $in: [null, ...AT_REST_MODES] as Prisma.InputJsonValue[] } };

/** Ce qui désigne, du plus récent au plus ancien, les messages d'une recherche. */
export type Designate = (after: CursorData | null, take: number) => Promise<readonly Placed[]>;

/**
 * Le terme dans le TEXTE du message, et dans le NOM d'origine d'une de ses pièces
 * (#25192, #25209) quand `pieceNames` le demande. Le nom d'une pièce ne se cherche
 * que sur un message que le serveur LIT : absent, nul, `server` ou `hybrid`,
 * jamais une valeur inconnue (#9224).
 */
export function messagesSaying(prisma: Reads, scope: NativeFilter, term: string, { pieceNames = false }: { readonly pieceNames?: boolean } = {}): Designate {
  const said = { content: carries(term) };
  const named = pieceNames ? carriersOf(prisma, { $and: [scope, READ_BY_THE_SERVER] }, { originalName: carries(term) }) : Promise.resolve([]);
  // Attendue à la première lecture : d'ici là, son refus ne doit pas passer pour un oubli.
  named.catch(() => undefined);
  return async (after, take) => {
    const pieces = await named;
    const answers = pieces.length === 0 ? said : { $or: [said, { _id: { $in: pieces.map(oid) } }] };
    return (await newest(prisma, { $and: [scope, answers] }, { after, take })).map(placed);
  };
}

/** Les lignes que l'appelant relit, sous sa garde, de ce qui est désigné : moins que `take` seulement s'il n'y en a plus. */
export const readDesignated = <T>(designate: Designate, read: (ids: string[]) => Promise<readonly T[]>) => {
  const from = async (after: CursorData | null, take: number): Promise<readonly T[]> => {
    const places = await designate(after, take);
    const rows = await readByIds(places.map(({ id }) => id), read);
    const last = places[places.length - 1];
    if (places.length < take || rows.length >= places.length) return rows;
    return [...rows, ...(await from({ createdAt: last.createdAt.toISOString(), id: last.id }, take - rows.length))];
  };
  return from;
};

const asString = (value: string): NativeFilter => ({ $cond: [{ $eq: [{ $type: value }, 'string'] }, value, ''] });

/** Les traductions du message, qu'elles soient rangées en carte ou en liste ; toute autre forme n'en porte aucune. */
const TRANSLATION_ENTRIES: NativeFilter = {
  $switch: {
    branches: [
      { case: { $eq: [{ $type: '$translations' }, 'object'] }, then: { $objectToArray: '$translations' } },
      { case: { $isArray: '$translations' }, then: { $map: { input: '$translations', in: { v: '$$this' } } } },
    ],
    default: [],
  },
};

const expressionMatches = (input: NativeFilter, term: string): NativeFilter => ({ $regexMatch: { input, regex: { $literal: patternOf(term) }, options: 'i' } });

export const contentSays = (term: string): NativeFilter => expressionMatches(asString('$content'), term);

/** Une traduction porte son texte sous `text` ou `content`, ou EST le texte. Chiffrée au repos, elle ne se cherche pas ici (#12822). */
export const someTranslationSays = (term: string): NativeFilter => ({
  $anyElementTrue: {
    $map: {
      input: TRANSLATION_ENTRIES,
      in: {
        $and: [
          { $ne: ['$$this.v.isEncrypted', true] },
          { $or: ['$$this.v', '$$this.v.text', '$$this.v.content'].map((value) => expressionMatches(asString(value), term)) },
        ],
      },
    },
  },
});

/** Un lot lu en entier : ce qui y répond, et sa dernière ligne quand il en reste après lui. */
export type Lot = { readonly answering: readonly string[]; readonly last: Placed | null };

const lotOf = (rows: readonly Placed[], take: number, answering: readonly string[]): Lot => ({ answering, last: rows.length < take ? null : rows[rows.length - 1] });

/** Un lot de messages traduits en clair, et ceux dont une traduction porte le terme. */
export async function translatedLot(prisma: Reads, scope: NativeFilter, term: string, take: number): Promise<Lot> {
  const rows = await newest<RawPlace & { readonly answers: boolean }>(
    prisma,
    { $and: [scope, { encryptionMode: null, translations: { $ne: null } }] },
    { after: null, take, project: { answers: someTranslationSays(term) } },
  );
  return lotOf(rows.map(placed), take, rows.filter(({ answers }) => answers).map(({ _id }) => _id.$oid));
}

/** Les traductions d'une transcription, réduites au texte et à ce qui le retire : une expression sur la carte `path`. */
export const transcribedTextsOf = (path: string): NativeFilter => ({
  $cond: [
    { $eq: [{ $type: path }, 'object'] },
    { $arrayToObject: { $map: { input: { $objectToArray: path }, in: { k: '$$this.k', v: { transcription: '$$this.v.transcription', deletedAt: '$$this.v.deletedAt' } } } } },
    null,
  ],
});

/** Un lot de messages dont une pièce est transcrite, avec de quoi juger la pièce et son message. */
export async function transcribedLot<Piece, Carrier>(
  prisma: Reads,
  scope: NativeFilter,
  take: number,
  { piece, carrier, answers }: { readonly piece: NativeFilter; readonly carrier: NativeFilter; readonly answers: (pieces: readonly Piece[], carrier: Carrier) => boolean },
): Promise<Lot> {
  const transcribed: NativeFilter = { transcription: { $ne: null } };
  const carriers = await carriersOf(prisma, scope, transcribed);
  if (carriers.length === 0) return { answering: [], last: null };
  const rows = await newest<RawPlace & Carrier>(prisma, { $and: [scope, { _id: { $in: carriers.map(oid) } }] }, { after: null, take, project: carrier });
  const pieces = (await prisma.messageAttachment.aggregateRaw({
    pipeline: [{ $match: { messageId: { $in: rows.map(({ _id }) => oid(_id.$oid)) }, ...transcribed } }, { $project: { messageId: 1, ...piece } }],
  })) as unknown as ReadonlyArray<Piece & { readonly messageId: { readonly $oid: string } }>;
  const carried = new Map<string, Piece[]>();
  for (const one of pieces) carried.set(one.messageId.$oid, [...(carried.get(one.messageId.$oid) ?? []), one]);
  return lotOf(rows.map(placed), take, rows.filter((row) => answers(carried.get(row._id.$oid) ?? [], row)).map(({ _id }) => _id.$oid));
}
