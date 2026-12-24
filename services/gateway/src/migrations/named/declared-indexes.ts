import type { Db } from 'mongodb';

/**
 * Les index qu'un modèle Prisma DÉCLARE, posés par une migration nommée — jamais
 * par `prisma db push` (#9035).
 *
 * Un index se reconnaît à sa CLÉ. Une collection absente est créée par son
 * premier index. Avant toute écriture, la pose lit tout et s'arrête sans rien
 * écrire devant : un doublon sous un futur unique (`null` et champ absent
 * confondus, comme l'index les confond), un index de même clé dont l'unicité
 * diverge ou qui est partiel, sparse, TTL ou à collation, ou le nom de Prisma
 * déjà porté par une autre clé. Ce contrôle préalable ne ferme pas une course :
 * un doublon écrit ENTRE le décompte et la construction fait échouer celle-ci
 * en E11000, et les index déjà construits dans la boucle restent posés. Rien
 * n'est corrompu et la migration se rejoue : elle ne refait que ce qui manque.
 */

type Key = Readonly<Record<string, 1>>;
export type DeclaredIndex = { readonly collection: string; readonly key: Key; readonly unique: boolean };

const keyOf = (fields: readonly string[]): Key => Object.fromEntries(fields.map((field) => [field, 1 as const]));
export const unique = (collection: string, ...fields: string[]): DeclaredIndex => ({ collection, key: keyOf(fields), unique: true });
export const plain = (collection: string, ...fields: string[]): DeclaredIndex => ({ collection, key: keyOf(fields), unique: false });

export const prismaName = (spec: DeclaredIndex) => `${spec.collection}_${Object.keys(spec.key).join('_')}_${spec.unique ? 'key' : 'idx'}`;
const sameKey = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);

type ExistingIndex = {
  readonly name: string;
  readonly key: object;
  readonly unique?: boolean;
  readonly sparse?: boolean;
  readonly partialFilterExpression?: object;
  readonly collation?: object;
  readonly expireAfterSeconds?: number;
};

const NARROWING_OPTIONS = ['sparse', 'partialFilterExpression', 'collation', 'expireAfterSeconds'] as const;

function divergence(existing: ExistingIndex, spec: DeclaredIndex): string | null {
  if ((existing.unique === true) !== spec.unique) return `unique=${existing.unique === true} au lieu de ${spec.unique}`;
  const options = NARROWING_OPTIONS.filter((option) => existing[option] !== undefined && existing[option] !== false);
  return options.length > 0 ? `options ${options.join(', ')} que Prisma ne pose pas` : null;
}
type Plan =
  | { readonly kind: 'present'; readonly spec: DeclaredIndex; readonly existing: string }
  | { readonly kind: 'create'; readonly spec: DeclaredIndex; readonly collectionAbsent: boolean }
  | { readonly kind: 'blocked'; readonly spec: DeclaredIndex; readonly reason: string };

async function existingCollections(db: Db, specs: readonly DeclaredIndex[]): Promise<ReadonlySet<string>> {
  const names = new Set(specs.map((spec) => spec.collection));
  const found = await db.listCollections({}, { nameOnly: true }).toArray();
  return new Set(found.map((collection) => collection.name).filter((name) => names.has(name)));
}

async function duplicateGroups(db: Db, spec: DeclaredIndex): Promise<number> {
  const groupId = Object.fromEntries(Object.keys(spec.key).map((field) => [field, { $ifNull: [`$${field}`, null] }]));
  const groups = await db
    .collection(spec.collection)
    .aggregate([{ $group: { _id: groupId, n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }], { allowDiskUse: true })
    .toArray();
  return groups.length;
}

async function planFor(db: Db, spec: DeclaredIndex, present: ReadonlySet<string>): Promise<Plan> {
  if (!present.has(spec.collection)) return { kind: 'create', spec, collectionAbsent: true };
  const indexes = (await db.collection(spec.collection).listIndexes().toArray()) as ExistingIndex[];
  const existing = indexes.find((index) => sameKey(index.key, spec.key));
  const differs = existing ? divergence(existing, spec) : null;
  if (existing && differs) {
    return { kind: 'blocked', spec, reason: `index ${existing.name} de même clé, ${differs} (décision à la main)` };
  }
  const homonym = indexes.find((index) => index.name === prismaName(spec) && !sameKey(index.key, spec.key));
  if (homonym) {
    return { kind: 'blocked', spec, reason: `le nom ${homonym.name} est déjà porté par la clé ${JSON.stringify(homonym.key)}` };
  }
  if (existing) return { kind: 'present', spec, existing: existing.name };
  if (!spec.unique) return { kind: 'create', spec, collectionAbsent: false };
  const duplicates = await duplicateGroups(db, spec);
  if (duplicates > 0) return { kind: 'blocked', spec, reason: `${duplicates} groupe(s) en doublon sous la clé` };
  return { kind: 'create', spec, collectionAbsent: false };
}

const reportLine = (plan: Plan, dryRun: boolean): string => {
  const label = `${plan.spec.collection}.${prismaName(plan.spec)}`;
  if (plan.kind === 'present') return `  ${label} : déjà présent (${plan.existing})`;
  if (plan.kind === 'blocked') return `  ${label} : BLOQUÉ — ${plan.reason}`;
  const verb = dryRun ? 'créerait' : 'créé';
  return `  ${label} : ${verb}${plan.spec.unique ? ' (unique)' : ''}${plan.collectionAbsent ? ' — collection absente, créée avec lui' : ''}`;
};

/** Pose ce qui manque, ou lève sans avoir rien écrit quand un index est bloqué. */
export async function layDeclaredIndexes(params: {
  readonly db: Db;
  readonly dryRun: boolean;
  readonly log: (line: string) => void;
  readonly issue: string;
  readonly specs: readonly DeclaredIndex[];
}): Promise<void> {
  const { db, dryRun, log, issue, specs } = params;
  const present = await existingCollections(db, specs);
  const plans: Plan[] = [];
  for (const spec of specs) plans.push(await planFor(db, spec, present));

  const blocked = plans.filter((plan) => plan.kind === 'blocked');
  if (blocked.length > 0) {
    blocked.forEach((plan) => log(reportLine(plan, dryRun)));
    log(`  ${blocked.length} index bloqué(s) : aucun index n'a été posé (doublon ou unicité divergente à traiter d'abord).`);
    throw new Error(`${issue} : ${blocked.length} index bloqué(s), rien n'a été écrit`);
  }

  for (const plan of plans) {
    if (plan.kind === 'create' && !dryRun) {
      await db
        .collection(plan.spec.collection)
        .createIndex(plan.spec.key, { name: prismaName(plan.spec), ...(plan.spec.unique ? { unique: true } : {}) });
    }
    log(reportLine(plan, dryRun));
  }
  const created = plans.filter((plan) => plan.kind === 'create').length;
  log(`  ${created} à créer, ${plans.length - created} déjà présent(s), sur ${plans.length} index.`);
}

export type PartialIndex = {
  readonly name: string;
  readonly key: Readonly<Record<string, 1>>;
  readonly partialFilterExpression: Readonly<Record<string, unknown>>;
};

/** Un index PARTIEL, que Prisma ne sait pas dire : reconnu à son NOM, posé une fois. */
export async function layPartialIndex(params: {
  readonly db: Db;
  readonly dryRun: boolean;
  readonly log: (line: string) => void;
  readonly collection: string;
  readonly index: PartialIndex;
}): Promise<void> {
  const { db, dryRun, log, collection } = params;
  const { name, key, partialFilterExpression } = params.index;
  const found = await db.listCollections({ name: collection }).toArray();
  const indexes = found.length === 0 ? [] : await db.collection(collection).listIndexes().toArray();
  if (indexes.some((existing) => existing.name === name)) {
    log(`  ${name} : déjà posé`);
    return;
  }
  if (dryRun) {
    log(`  poserait l'index partiel ${name}`);
    return;
  }
  await db.collection(collection).createIndex(key, { name, partialFilterExpression });
  log(`  ${name} posé`);
}
