import type { Db } from 'mongodb';
import type { NamedMigration } from './types';

/**
 * #22266 — les index des huit collections que le schéma déclare depuis la
 * révision servie en production : My Kernel (#21480), le nom de contact et le
 * journal des suggestions d'amis. Jamais par `prisma db push` (#9035).
 *
 * Les uniques ne sont pas décoratifs : `KernelVaultService` crée le coffre et
 * son registre d'essais une seule fois par compte, et seul l'index empêche une
 * course d'en créer deux (ce qui contournerait l'échelle d'échecs 3/5/7/10).
 *
 * Un index se reconnaît à sa CLÉ. Une collection absente est créée par son
 * premier index. Avant toute écriture, la migration lit tout et s'arrête sans
 * rien poser devant : un doublon sous un futur unique (`null` et champ absent
 * confondus, comme l'index les confond), un index de même clé dont l'unicité
 * diverge ou qui est partiel, sparse, TTL ou à collation, ou le nom de Prisma
 * déjà porté par une autre clé. Ce contrôle préalable ne ferme pas une course :
 * un doublon écrit ENTRE le décompte et la construction fait échouer celle-ci
 * en E11000, et les index déjà construits dans la boucle restent posés. Rien
 * n'est corrompu et la migration se rejoue : elle ne refait que ce qui manque.
 * Additive et idempotente.
 *
 * `KernelItem [vaultId, depositKeyId]` (#25158, dépôts sans code) y est entré après
 * coup : une base déjà migrée la REJOUE avant d'ouvrir `KERNEL_DEPOSIT_ENABLED`.
 * `KernelErasureNotice` et `KernelRefusedFile` (#26095, #26096) aussi ; sans leurs index,
 * leurs reprises marchent (deux premiers effacements ensemble se rejouent), sur des collections presque toujours vides.
 */

type Key = Readonly<Record<string, 1>>;
type Spec = { readonly collection: string; readonly key: Key; readonly unique: boolean };

const unique = (collection: string, ...fields: string[]): Spec => ({ collection, key: keyOf(fields), unique: true });
const plain = (collection: string, ...fields: string[]): Spec => ({ collection, key: keyOf(fields), unique: false });
const keyOf = (fields: readonly string[]): Key => Object.fromEntries(fields.map((field) => [field, 1 as const]));

export const KERNEL_CONTACT_SUGGESTION_INDEXES: readonly Spec[] = [
  unique('KernelVault', 'userId'),
  plain('KernelVault', 'state'),
  unique('KernelCategoryKey', 'vaultId', 'category'),
  unique('KernelItem', 'vaultId', 'clientItemId'),
  plain('KernelItem', 'vaultId', 'category', 'state', 'createdAt'),
  plain('KernelItem', 'state', 'createdAt'),
  plain('KernelItem', 'vaultId', 'depositKeyId'),
  unique('KernelAttemptLedger', 'vaultId'),
  unique('KernelDestroyToken', 'tokenHash'),
  plain('KernelDestroyToken', 'vaultId'),
  unique('KernelSession', 'tokenHash'),
  plain('KernelSession', 'vaultId'),
  plain('KernelSession', 'expiresAt'),
  plain('KernelErasureNotice', 'dueAt'),
  plain('KernelErasureNotice', 'userId'),
  plain('KernelRefusedFile', 'retryAt'),
  unique('ContactAlias', 'ownerId', 'targetUserId'),
  plain('ContactAlias', 'targetUserId'),
  unique('FriendSuggestion', 'userId', 'suggestedUserId', 'day'),
  plain('FriendSuggestion', 'userId', 'day'),
  plain('FriendSuggestion', 'suggestedUserId'),
];

const prismaName = (spec: Spec) => `${spec.collection}_${Object.keys(spec.key).join('_')}_${spec.unique ? 'key' : 'idx'}`;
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

function divergence(existing: ExistingIndex, spec: Spec): string | null {
  if ((existing.unique === true) !== spec.unique) return `unique=${existing.unique === true} au lieu de ${spec.unique}`;
  const options = NARROWING_OPTIONS.filter((option) => existing[option] !== undefined && existing[option] !== false);
  return options.length > 0 ? `options ${options.join(', ')} que Prisma ne pose pas` : null;
}
type Plan =
  | { readonly kind: 'present'; readonly spec: Spec; readonly existing: string }
  | { readonly kind: 'create'; readonly spec: Spec; readonly collectionAbsent: boolean }
  | { readonly kind: 'blocked'; readonly spec: Spec; readonly reason: string };

async function existingCollections(db: Db): Promise<ReadonlySet<string>> {
  const names = new Set(KERNEL_CONTACT_SUGGESTION_INDEXES.map((spec) => spec.collection));
  const found = await db.listCollections({}, { nameOnly: true }).toArray();
  return new Set(found.map((collection) => collection.name).filter((name) => names.has(name)));
}

async function duplicateGroups(db: Db, spec: Spec): Promise<number> {
  const groupId = Object.fromEntries(Object.keys(spec.key).map((field) => [field, { $ifNull: [`$${field}`, null] }]));
  const groups = await db
    .collection(spec.collection)
    .aggregate([{ $group: { _id: groupId, n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }], { allowDiskUse: true })
    .toArray();
  return groups.length;
}

async function planFor(db: Db, spec: Spec, present: ReadonlySet<string>): Promise<Plan> {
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

export const kernelContactAliasFriendSuggestionIndexes: NamedMigration = {
  name: '2026-12-06-kernel-contact-alias-friend-suggestion-indexes',
  issue: '#22266',
  summary:
    'index de KernelVault, KernelCategoryKey, KernelItem, KernelAttemptLedger, KernelDestroyToken, KernelSession, ContactAlias et FriendSuggestion (uniques compris), doublons refusés avant toute écriture',
  async run({ db, dryRun, log }) {
    const present = await existingCollections(db);
    const plans: Plan[] = [];
    for (const spec of KERNEL_CONTACT_SUGGESTION_INDEXES) plans.push(await planFor(db, spec, present));

    const blocked = plans.filter((plan) => plan.kind === 'blocked');
    if (blocked.length > 0) {
      blocked.forEach((plan) => log(reportLine(plan, dryRun)));
      log(`  ${blocked.length} index bloqué(s) : aucun index n'a été posé (doublon ou unicité divergente à traiter d'abord).`);
      throw new Error(`#22266 : ${blocked.length} index bloqué(s), rien n'a été écrit`);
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
  },
};
