/**
 * Un `participant.findMany` BORNÉ joué sur des lignes NUES — le double que
 * `loadLiveAudience` (#20007) exige, et que les doubles ordinaires ne peuvent
 * pas remplacer.
 *
 * ## Il EXIGE `take`, il ne se contente pas de l'honorer
 *
 * Un double qui ignore `take` rend toute la table : retirer la borne de la
 * production laisse alors les témoins VERTS, et la seule garde de mémoire du
 * chemin disparaît sans qu'un seul rougisse. C'est la forme la plus discrète du
 * mensonge d'un double — il ne mentit pas par ce qu'il RÉPOND mais par ce qu'il
 * ACCEPTE (cycle 185, un `orderBy` TABLEAU lu comme un objet ; cycle 188, un
 * `to(room: string)` qui rangeait un TABLEAU sous une clé innommable). Ici,
 * `take` est REQUIS, et toute forme non modélisée — `cursor`, `skip`, un
 * `orderBy` quelconque — **jette** : la pagination au curseur a été écrite puis
 * retirée de ce chemin (aucun index ne servait son tri), et un double qui
 * l'accepterait en silence laisserait revenir ce qu'un audit a retiré.
 *
 * Le `where`, lui, est APPLIQUÉ (par `matchesMongoWhere`, donc un champ ABSENT
 * n'est pas un champ à `null`) : c'est ce qui rend la clause `bannedAt` de
 * `PARTICIPATION_VIVANTE` observable par un témoin.
 */
import { matchesMongoWhere, type MongoDocument } from './mongo-where';

const MODELLED_ARGS = new Set(['where', 'select', 'take']);

export type ParticipantFindManyArgs = {
  readonly where?: MongoDocument;
  readonly select?: Record<string, unknown>;
  readonly take?: number;
};

export type LiveParticipantTableHooks = {
  /** Appelé AVANT la lecture. Un témoin y fait LEVER la requête. */
  readonly onRead?: (read: number) => void;
  /**
   * **`false` pour RENDRE LA LIGNE ENTIÈRE quoi que la production ait
   * projeté** — l'ancien comportement, désormais une DEMANDE explicite (#20917).
   *
   * Le double APPLIQUE le `select` par défaut depuis #20917, relations
   * imbriquées comprises. Avant, il en était AVEUGLE, et **un tel double ne
   * peut, PAR CONSTRUCTION, pas voir une projection manquante** : il ne couvre
   * pas mal cette classe de défaut, il la certifie absente sans la regarder.
   * C'est ce qui a laissé trois lectures d'audience lire un lien de partage par
   * un repli (`anonymousSession.shareLinkId`) que leur `select` ne demandait
   * pas — repli jamais déclenché, invité sans compte vu « sans lien », donc
   * admis même par un lien FERMÉ — pendant que leurs témoins restaient verts et
   * que `tsc` restait muet (#20906).
   *
   * **Le renversement du défaut n'a fait tomber AUCUN témoin** : 216 suites,
   * 3 336 témoins, mesurés sur `dev` à `c8928d567`. Le coût redouté — « lire ce
   * qui tombe » — était nul, et c'est une mesure, pas une chance : aucun harnais
   * n'assertait sur une colonne que son site de production ne demande pas.
   *
   * Passer `false` est donc une exception à JUSTIFIER sur place : un harnais qui
   * en a besoin assert, par construction, sur une donnée que la production ne
   * reçoit pas.
   */
  readonly projectRows?: boolean;
};

/** Ne garde de la ligne que ce que `select` demande, relations imbriquées comprises. */
const project = (row: MongoDocument, select: Record<string, unknown> | undefined): MongoDocument => {
  if (!select) return row;
  const kept: Record<string, unknown> = {};
  for (const [key, want] of Object.entries(select)) {
    if (!(key in row) || want === false || want === undefined) continue;
    const value = (row as Record<string, unknown>)[key];
    const nested = typeof want === 'object' && want !== null ? (want as { select?: Record<string, unknown> }).select : undefined;
    kept[key] = nested && value !== null && typeof value === 'object'
      ? project(value as MongoDocument, nested)
      : value;
  }
  return kept as MongoDocument;
};

export type LiveParticipantTable = {
  readonly findMany: (args?: ParticipantFindManyArgs) => Promise<MongoDocument[]>;
  /** Combien de lectures la production a réellement demandées. */
  readonly reads: () => number;
  /** Les arguments de la dernière lecture — pour asserter la BORNE elle-même. */
  readonly lastArgs: () => ParticipantFindManyArgs | null;
};

export function liveParticipantTable(
  rows: readonly MongoDocument[],
  hooks?: LiveParticipantTableHooks,
): LiveParticipantTable {
  let reads = 0;
  let last: ParticipantFindManyArgs | null = null;

  const findMany = async (args: ParticipantFindManyArgs = {}): Promise<MongoDocument[]> => {
    for (const key of Object.keys(args)) {
      if (!MODELLED_ARGS.has(key)) throw new Error(`double participant : argument non modélisé « ${key} »`);
    }
    if (typeof args.take !== 'number') {
      throw new Error('double participant : une lecture de participants sans `take` est un `findMany` NU (#4165)');
    }

    reads += 1;
    last = args;
    hooks?.onRead?.(reads);

    const matched = rows.filter((row) => matchesMongoWhere(row, args.where ?? {})).slice(0, args.take);
    return hooks?.projectRows === false ? matched : matched.map((row) => project(row, args.select));
  };

  return { findMany, reads: () => reads, lastArgs: () => last };
}
