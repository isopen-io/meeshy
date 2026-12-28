import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { PreferenceCategory, PreferenceDocument } from './preference-registry';

/**
 * LA fusion d'un `PATCH` de réglages, faite DANS la base (#18910).
 *
 * « Lire la catégorie, la fusionner côté serveur, réécrire la colonne ENTIÈRE »
 * perd une écriture dès que deux gestes se recouvrent : les deux lectures
 * précèdent les deux écritures, et la dernière efface la clé de l'autre. Sur
 * un réseau lent, couper « Son » puis « Jeu » 300 ms plus tard laissait l'écran
 * sur deux coupures et le serveur sur une seule.
 *
 * Un pipeline de mise à jour s'applique d'un seul tenant au document : chaque
 * catégorie devient `défauts ← stocké ← clés nommées`, exactement la fusion que
 * la route faisait en mémoire (les défauts comblent, le stocké gagne sur eux,
 * le corps gagne sur tout). Deux gestes s'enchaînent sur la valeur de l'autre.
 *
 * Deux précautions de l'évaluateur de Mongo :
 *  - `$literal` : un réglage dont la valeur est une chaîne commençant par `$`
 *    serait lu comme un chemin de champ ;
 *  - `$type` : une colonne qui n'est pas un objet (`null`, absente, héritée)
 *    vaut `{}` — `$mergeObjects` lèverait sur une chaîne.
 *
 * Une catégorie à rangement propre (`privacy`, ses lignes de janvier 2026) passe
 * en `defaults` ce que son `readStored` a lu : cette lecture ne comble que les
 * clés absentes, la valeur VIVANTE gagne sur elle.
 *
 * Un REMPLACEMENT et une RÉINITIALISATION suivent la même règle pour les clés
 * qu'ils gardent (`keptWhenUnnamed`) : leur valeur se lit dans la base, au moment
 * d'écrire, jamais d'une lecture qu'un refus posé entre-temps a périmée.
 */

export type AtomicCategoryMerge = {
  /** `agent` (#24284) vit dans la même ligne, hors du registre : `/me/agent` est sa seule porte. */
  readonly category: PreferenceCategory | 'agent';
  readonly defaults: PreferenceDocument;
  /** Ce que le corps NOMME, et rien d'autre. */
  readonly submitted: PreferenceDocument;
};

/** Ce qu'un remplacement écrit, et les clés que le corps ne nomme pas mais que la colonne garde. */
export type AtomicCategoryReplacement = {
  readonly category: PreferenceCategory;
  readonly document: PreferenceDocument;
  readonly kept: readonly string[];
};

export type AtomicCategoryReset = Pick<AtomicCategoryReplacement, 'category' | 'kept'>;

/** La collection Mongo de `UserPreferences` (`@@map("user_preferences")`). */
const COLLECTION = 'user_preferences';

const objectOrEmpty = (field: string) => ({
  $cond: [{ $eq: [{ $type: `$${field}` }, 'object'] }, `$${field}`, {}],
});

/** Les clés `kept` de la colonne, telles qu'elles valent au moment où le pipeline s'applique. */
const livingKeys = (field: string, kept: readonly string[]) => ({
  $arrayToObject: {
    $filter: { input: { $objectToArray: objectOrEmpty(field) }, cond: { $in: ['$$this.k', { $literal: kept }] } },
  },
});

type ColumnExpression = readonly [category: AtomicCategoryMerge['category'], expression: unknown];

const mergeOf = ({ category, defaults, submitted }: AtomicCategoryMerge): ColumnExpression => [
  category,
  { $mergeObjects: [{ $literal: defaults }, objectOrEmpty(category), { $literal: submitted }] },
];

const replacementOf = ({ category, document, kept }: AtomicCategoryReplacement): ColumnExpression => [
  category,
  { $mergeObjects: [{ $literal: document }, livingKeys(category, kept)] },
];

/** `null` sert les défauts : une colonne réinitialisée n'est un objet que si elle garde quelque chose. */
const resetOf = ({ category, kept }: AtomicCategoryReset): ColumnExpression => {
  const living = livingKeys(category, kept);
  return [category, { $cond: [{ $eq: [living, { $literal: {} }] }, null, living] }];
};

const columnsCommand = (userId: string, columns: readonly ColumnExpression[]): Record<string, unknown> => ({
  update: COLLECTION,
  updates: [{ q: { userId: { $oid: userId } }, u: [{ $set: { ...Object.fromEntries(columns), updatedAt: '$$NOW' } }] }],
});

export const atomicMergeCommand = (userId: string, merges: readonly AtomicCategoryMerge[]): Record<string, unknown> =>
  columnsCommand(userId, merges.map(mergeOf));

/** La ligne relue : `id` et les catégories que le `select` a demandées. */
export type PreferenceRow = { readonly id: string } & { readonly [category: string]: unknown };

type WriteOutcome = { readonly n?: number; readonly writeErrors?: readonly unknown[] };

export type AtomicMergePrisma = Pick<PrismaClient, 'userPreferences' | '$runCommandRaw'>;

/** Applique le pipeline et rend le nombre de lignes touchées ; une erreur d'écriture LÈVE. */
async function writeColumns(prisma: AtomicMergePrisma, userId: string, columns: readonly ColumnExpression[]): Promise<number> {
  const outcome = (await prisma.$runCommandRaw(columnsCommand(userId, columns) as never)) as WriteOutcome;
  if ((outcome.writeErrors?.length ?? 0) > 0) throw new Error(`Écriture atomique des préférences refusée (userId=${userId})`);
  return outcome.n ?? 1;
}

/**
 * Applique le pipeline et rend la ligne RELUE sous le `select` de l'appelant, la
 * même forme que l'`upsert` qu'elle remplace.
 *
 * La ligne naît ici si elle manque : `UserPreferences` n'a pas de créateur à
 * l'inscription. Le `upsert` à `update` vide ne réécrit aucune colonne. Une
 * mise à jour qui ne touche aucune ligne, ou qui rend une erreur d'écriture,
 * LÈVE : le client reçoit un 500 et retente, jamais un 200 sur une valeur perdue.
 */
async function writeAndReread(
  prisma: AtomicMergePrisma,
  userId: string,
  columns: readonly ColumnExpression[],
  select: Readonly<Record<string, boolean>>
): Promise<PreferenceRow> {
  await prisma.userPreferences.upsert({ where: { userId }, create: { userId }, update: {}, select: { id: true } });

  if ((await writeColumns(prisma, userId, columns)) === 0) {
    throw new Error(`Écriture atomique des préférences sans ligne (userId=${userId})`);
  }

  const row = await prisma.userPreferences.findUnique({ where: { userId }, select });
  if (!row) throw new Error(`Préférences introuvables après écriture (userId=${userId})`);
  // Prisma type une ligne sous un `select` dynamique par `never` : la forme
  // est celle que `select` vient de demander, `id` compris.
  return row as unknown as PreferenceRow;
}

export function mergeCategoriesAtomically(
  prisma: AtomicMergePrisma,
  userId: string,
  merges: readonly AtomicCategoryMerge[],
  select: Readonly<Record<string, boolean>>
): Promise<PreferenceRow> {
  return writeAndReread(prisma, userId, merges.map(mergeOf), select);
}

export function replaceCategoriesAtomically(
  prisma: AtomicMergePrisma,
  userId: string,
  replacements: readonly AtomicCategoryReplacement[],
  select: Readonly<Record<string, boolean>>
): Promise<PreferenceRow> {
  return writeAndReread(prisma, userId, replacements.map(replacementOf), select);
}

/** Aucune ligne n'est créée : qui n'a jamais rien écrit est déjà aux valeurs par défaut. */
export async function resetCategoriesAtomically(
  prisma: AtomicMergePrisma,
  userId: string,
  resets: readonly AtomicCategoryReset[]
): Promise<void> {
  await writeColumns(prisma, userId, resets.map(resetOf));
}

/**
 * Les autres écrivains d'une colonne de préférences (traduction automatique, clonage vocal) : ces clés-là, et
 * rien d'autre, posées dans la base sur la valeur vivante — jamais « lire, fusionner, réécrire » (#18910, audit).
 */
export function mergePreferenceKeysAtomically(
  prisma: AtomicMergePrisma,
  userId: string,
  category: PreferenceCategory,
  keys: PreferenceDocument,
  select: Readonly<Record<string, boolean>> = { id: true },
): Promise<PreferenceRow> {
  return mergeCategoriesAtomically(prisma, userId, [{ category, defaults: {}, submitted: keys }], select);
}
