/**
 * L'ÉCRIVAIN UNIQUE du lien entre deux personnes (#13926).
 *
 * Trois sites écrivent « ces deux-là sont amis » — l'acceptation d'une demande
 * (`friend-requests-core`), l'affiliation (`AffiliateTrackingService`) et le
 * rattrapage (`userRelationBackfill`) — et un quatrième l'efface (la rupture :
 * suppression d'une demande ACCEPTÉE). Ils passent TOUS par ce module : trois
 * écrivains jumeaux de la même ligne diverge­raient en silence.
 *
 * ## Les règles
 *
 * - Une ligne par paire NON orientée (`relationPairKey`), deux accords : celui
 *   de `low` envers `high`, celui de `high` envers `low`. Le niveau effectif est
 *   le minimum des deux, et ce module ne le sert pas (la loi d'accès le lit).
 * - `recordFriendship` RELÈVE chaque accord à FRIEND au moins, ne BAISSE jamais
 *   : une paire déjà à Proche ou Sang le reste (aucune rétrogradation
 *   rétroactive). Rejouée, elle ne change rien.
 * - `resetFriendship` ramène les deux accords à PUBLIC. SILENCIEUX : il n'émet
 *   rien, ni événement ni notification (RG-07). La baisse est gravée dans
 *   l'historique, que `visibleRelationTransitions` ne sert jamais.
 * - `backfillFriendship` (le rattrapage) relève à FRIEND comme l'acceptation —
 *   une demande acceptée se lit FRIEND même quand une ligne est née plus bas
 *   avant le rattrapage (Connaissance automatique) — mais ne défait JAMAIS une
 *   baisse gravée APRÈS l'acceptation : elle a été réglée par l'une des deux
 *   personnes, et rejouer le rattrapage ne la contredit pas. Une baisse
 *   ANTÉRIEURE à l'acceptation (amitié rompue puis renouée dont l'écriture du
 *   lien a échoué) ne retient rien : l'acceptation est plus récente. Sans date
 *   d'acceptation, la baisse l'emporte (fail-closed).
 * - Course : la paire est unique en base (`P2002`). Un écrivain qui perd la
 *   course relit la ligne gagnante et reprend ; une mise à jour porte les
 *   accords LUS dans son `where` (garde optimiste) et relit si la ligne a bougé.
 *
 * L'échec d'écriture est l'affaire de l'APPELANT : la demande acceptée reste la
 * vérité de repli tant que la loi d'accès lit `FriendRequest` à défaut de ligne.
 */
import {
  compareRelationLevel,
  isRelationDrop,
  maxRelationLevel,
  minRelationLevel,
  parseRelationLevel,
  relationPairKey,
  relationSideOf,
  type RelationLevel,
  type RelationPairKey,
  type RelationTransition,
} from '@meeshy/shared/types/relation';

export type RelationOrigin = 'request' | 'backfill-friend' | 'auto-acquaintance';

/**
 * Ce qui a causé un passage (#14406, contre-audit #14464 N1/N2) : la Connaissance
 * AUTOMATIQUE, un geste (`explicit`), ou une annulation du système — blocage, âge
 * déclaré (`system`, contre-audit #14464 N11). C'est elle, et jamais l'`origin` de la ligne
 * (posée à la création, jamais changée), qui dit si une Connaissance est automatique.
 */
export type RelationTransitionCause = 'auto-acquaintance' | 'explicit' | 'system';

export type WrittenTransition = RelationTransition & { readonly cause: RelationTransitionCause };

export type StoredRelationTransition = {
  readonly actorId?: string;
  readonly from: string;
  readonly to: string;
  readonly at?: Date | null;
  readonly cause?: string | null;
};

export type CompactedRelationTransition = {
  readonly actorId: string;
  readonly from: RelationLevel;
  readonly to: RelationLevel;
  readonly at?: Date | null;
  readonly cause: RelationTransitionCause;
};

export type UserRelationRow = {
  readonly id: string;
  readonly userLowId: string;
  readonly userHighId: string;
  readonly grantedByLow?: string | null;
  readonly grantedByHigh?: string | null;
  readonly levelSince?: Date | null;
  readonly cooldownLowUntil?: Date | null;
  readonly cooldownHighUntil?: Date | null;
  readonly origin?: string | null;
  readonly transitions?: ReadonlyArray<StoredRelationTransition> | null;
};

type NewUserRelation = RelationPairKey & {
  readonly grantedByLow: RelationLevel;
  readonly grantedByHigh: RelationLevel;
  readonly levelSince: Date;
  readonly origin: RelationOrigin;
  readonly transitions: WrittenTransition[];
  readonly cooldownLowUntil?: Date;
  readonly cooldownHighUntil?: Date;
};

export interface UserRelationDb {
  readonly userRelation: {
    findUnique(args: {
      where: { userLowId_userHighId: RelationPairKey };
    }): PromiseLike<UserRelationRow | null>;
    create(args: { data: NewUserRelation }): PromiseLike<unknown>;
    updateMany(args: {
      where: { id: string; grantedByLow?: string | null; grantedByHigh?: string | null };
      data: {
        grantedByLow?: RelationLevel;
        grantedByHigh?: RelationLevel;
        levelSince?: Date;
        cooldownLowUntil?: Date;
        cooldownHighUntil?: Date;
        transitions?: { set: WrittenTransition[] };
      };
    }): PromiseLike<{ count: number }>;
  };
}

export type RelationWriteOutcome = 'created' | 'raised' | 'unchanged' | 'ignored';
export type RelationResetOutcome = 'reset' | 'unchanged' | 'ignored';

type Grants = { readonly low: RelationLevel; readonly high: RelationLevel };

const MAX_ATTEMPTS = 4;

const grantsOf = (row: UserRelationRow): Grants => ({
  low: parseRelationLevel(row.grantedByLow),
  high: parseRelationLevel(row.grantedByHigh),
});

const effectiveLevel = (grants: Grants): RelationLevel => minRelationLevel(grants.low, grants.high);

/** Le niveau EFFECTIF d'une ligne : le minimum des deux accords, tout illisible lu PUBLIC. */
export const effectiveLevelOfRow = (row: UserRelationRow): RelationLevel => effectiveLevel(grantsOf(row));

/** Ce que `userId` accorde dans cette ligne. */
export const grantedByUser = (row: UserRelationRow, userId: string): RelationLevel => {
  const grants = grantsOf(row);
  return row.userLowId === userId ? grants.low : grants.high;
};

const passagesBetween = (
  pair: RelationPairKey,
  from: Grants,
  to: Grants,
  at: Date,
  cause: RelationTransitionCause,
): WrittenTransition[] =>
  ([
    { side: 'low', actorId: pair.userLowId },
    { side: 'high', actorId: pair.userHighId },
  ] as const)
    .filter(({ side }) => from[side] !== to[side])
    .map(({ side, actorId }) => ({ actorId, from: from[side], to: to[side], at, cause }));

const lastPassageIndexOf = (row: UserRelationRow, actorId: string): number =>
  (row.transitions ?? []).map((t) => t.actorId).lastIndexOf(actorId);

/**
 * Un passage de la Connaissance automatique. Un passage écrit AVANT que la cause
 * existe (sans `cause`) l'est s'il entre en Connaissance depuis PUBLIC sur une ligne
 * née automatique : c'est ce qu'écrivait la création automatique, et tout passage
 * postérieur porte sa cause. Une ligne née automatique sans aucun passage d'un côté
 * (antérieure à l'historique) se lit de même. Un passage hérité qui SUIT une baisse
 * n'est jamais automatique (contre-audit #14464 N8) : l'ancienne création
 * automatique ne montait jamais après une baisse (`refuseAfterAnyDrop`), c'est donc
 * un geste — une Connaissance redemandée et acceptée.
 */
const isAutomaticPassageAt = (
  transitions: ReadonlyArray<StoredRelationTransition>,
  index: number,
  origin: string | null | undefined,
): boolean => {
  const passage = transitions[index];
  if (!passage || passage.to !== 'ACQUAINTANCE') return false;
  if (typeof passage.cause === 'string') return passage.cause === 'auto-acquaintance';
  const followsADrop = transitions
    .slice(0, index)
    .some((t) => isRelationDrop({ from: parseRelationLevel(t.from), to: parseRelationLevel(t.to) }));
  return origin === 'auto-acquaintance' && passage.from === 'PUBLIC' && !followsADrop;
};

const isAutomaticPassage = (row: UserRelationRow, index: number): boolean => {
  if (index < 0) return row.origin === 'auto-acquaintance';
  return isAutomaticPassageAt(row.transitions ?? [], index, row.origin);
};

/**
 * Borne l'historique stocké (#14405) : par acteur, la première montée vers
 * chaque niveau, la dernière baisse, le dernier passage et la dernière baisse
 * depuis BLOOD — rien d'autre. Les lectures existantes (montées visibles,
 * `hasRecordedDrop`, `dropOutlivesAcceptance`, `lienSangDepuis`) ne lisent que
 * cela. Le verdict de cause d'un passage hérité sans `cause` est tranché sur
 * l'historique COMPLET, avant réduction : écarter une baisse ne doit pas faire
 * passer une remontée explicite pour automatique. Une baisse sans date est la
 * plus récente (fail-closed, comme `dropOutlivesAcceptance`) — sauf pour la
 * dernière baisse depuis BLOOD : `lienSangDepuis` exige une date, la baisse
 * datée est la seule preuve valable et prime sur une baisse sans date.
 */
export function compactRelationTransitions(
  transitions: ReadonlyArray<StoredRelationTransition>,
  origin: string | null | undefined,
): CompactedRelationTransition[] {
  const kept = new Set<number>();
  const firstRiseSeen = new Set<string>();
  const lastDrop = new Map<string, number>();
  const lastBloodDrop = new Map<string, number>();
  const lastPassage = new Map<string, number>();
  const recency = (t: StoredRelationTransition): number => (t.at instanceof Date ? t.at.getTime() : Number.POSITIVE_INFINITY);
  const bloodRecency = (t: StoredRelationTransition): number => (t.at instanceof Date ? t.at.getTime() : Number.NEGATIVE_INFINITY);
  const rememberDrop = (map: Map<string, number>, actor: string, index: number, rank: (t: StoredRelationTransition) => number): void => {
    const current = map.get(actor);
    if (current === undefined || rank(transitions[index]) >= rank(transitions[current])) map.set(actor, index);
  };

  transitions.forEach((t, index) => {
    const actor = t.actorId ?? '';
    lastPassage.set(actor, index);
    const from = parseRelationLevel(t.from);
    const to = parseRelationLevel(t.to);
    if (compareRelationLevel(to, from) > 0) {
      const key = `${actor}|${to}`;
      if (!firstRiseSeen.has(key)) {
        firstRiseSeen.add(key);
        kept.add(index);
      }
    }
    if (isRelationDrop({ from, to })) {
      rememberDrop(lastDrop, actor, index, recency);
      if (from === 'BLOOD') rememberDrop(lastBloodDrop, actor, index, bloodRecency);
    }
  });
  for (const index of [...lastDrop.values(), ...lastBloodDrop.values(), ...lastPassage.values()]) kept.add(index);

  return [...kept].sort((a, b) => a - b).map((index) => {
    const t = transitions[index];
    const cause: RelationTransitionCause =
      t.cause === 'auto-acquaintance' || t.cause === 'explicit' || t.cause === 'system'
        ? t.cause
        : isAutomaticPassageAt(transitions, index, origin)
          ? 'auto-acquaintance'
          : 'explicit';
    const base = { actorId: t.actorId ?? '', from: parseRelationLevel(t.from), to: parseRelationLevel(t.to), cause };
    return t.at === undefined ? base : { ...base, at: t.at };
  });
}

/**
 * Une Connaissance AUTOMATIQUE et restée telle quelle (#14406, contre-audit #14464) :
 * ACQUAINTANCE des deux côtés, et le DERNIER passage de chacun est celui de la
 * Connaissance automatique — quelle que soit l'`origin` de la ligne. Une Connaissance
 * choisie (demande acceptée, redescente d'Ami) ne l'est jamais.
 */
export const isAutomaticAcquaintance = (row: UserRelationRow | null): boolean =>
  row !== null &&
  row.grantedByLow === 'ACQUAINTANCE' &&
  row.grantedByHigh === 'ACQUAINTANCE' &&
  [row.userLowId, row.userHighId].every((actorId) => isAutomaticPassage(row, lastPassageIndexOf(row, actorId)));

/** La paire a-t-elle déjà été Connaissance automatique ? Sa renaissance ne se réannonce pas (contre-audit #14464 N4). */
export const wasEverAutomatic = (row: UserRelationRow | null): boolean =>
  row !== null && (row.transitions ?? []).some((_, index) => isAutomaticPassage(row, index));

/**
 * Un lien CHOISI (#14682) : niveau effectif au moins Connaissance et pas une
 * Connaissance automatique restée telle quelle. L'accord unilatéral reste
 * PUBLIC en effectif ; une Connaissance née toute seule ne suffit pas.
 */
export const isChosenLink = (row: UserRelationRow | null): boolean =>
  row !== null && compareRelationLevel(effectiveLevelOfRow(row), 'ACQUAINTANCE') >= 0 && !isAutomaticAcquaintance(row);

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';

const pairOf = (userA: string, userB: string): RelationPairKey | null =>
  !userA || !userB || userA === userB ? null : relationPairKey(userA, userB);

/** Le cool-down de 30 jours (RG-08) : `userId` ne peut plus demander de montée avant `until`. */
type CooldownWrite = { readonly userId: string; readonly until: Date };

const cooldownColumn = (
  pair: RelationPairKey,
  cooldown: CooldownWrite,
): { cooldownLowUntil: Date } | { cooldownHighUntil: Date } =>
  relationSideOf(pair, cooldown.userId) === 'low' ? { cooldownLowUntil: cooldown.until } : { cooldownHighUntil: cooldown.until };

/** Jusqu'à quand `userId` est retenu de demander une montée à cette paire ; `null` = libre. */
export const cooldownUntilOf = (row: UserRelationRow | null, userId: string): Date | null => {
  if (!row) return null;
  const until = row.userLowId === userId ? row.cooldownLowUntil : row.userHighId === userId ? row.cooldownHighUntil : null;
  return until instanceof Date ? until : null;
};

export const cooldownEnd = (from: Date, days: number): Date => new Date(from.getTime() + days * 86_400_000);

type Creation = 'created' | 'exists';

async function createRow(
  db: UserRelationDb,
  pair: RelationPairKey,
  params: { origin: RelationOrigin; at: Date; level: RelationLevel; cause: RelationTransitionCause },
): Promise<Creation> {
  const granted: Grants = { low: params.level, high: params.level };
  try {
    await db.userRelation.create({
      data: {
        ...pair,
        grantedByLow: granted.low,
        grantedByHigh: granted.high,
        levelSince: params.at,
        origin: params.origin,
        transitions: passagesBetween(pair, { low: 'PUBLIC', high: 'PUBLIC' }, granted, params.at, params.cause),
      },
    });
    return 'created';
  } catch (error) {
    if (isUniqueViolation(error)) return 'exists';
    throw error;
  }
}

/** Déplace les deux accords vers `target` ; `false` si la ligne a bougé depuis la lecture. */
async function moveTo(
  db: UserRelationDb,
  row: UserRelationRow,
  pair: RelationPairKey,
  target: Grants,
  at: Date,
  cooldown: CooldownWrite | null = null,
  cause: RelationTransitionCause = 'explicit',
): Promise<boolean> {
  const current = grantsOf(row);
  const passages = passagesBetween(pair, current, target, at, cause);
  const { count } = await db.userRelation.updateMany({
    where: { id: row.id, grantedByLow: row.grantedByLow, grantedByHigh: row.grantedByHigh },
    data: {
      grantedByLow: target.low,
      grantedByHigh: target.high,
      ...(effectiveLevel(current) === effectiveLevel(target) ? {} : { levelSince: at }),
      ...(cooldown ? cooldownColumn(pair, cooldown) : {}),
      transitions: { set: compactRelationTransitions([...(row.transitions ?? []), ...passages], row.origin) as WrittenTransition[] },
    },
  });
  return count > 0;
}

/**
 * Réaffirme une Connaissance AUTOMATIQUE comme CHOISIE (#14608, N14) : un passage
 * à niveau égal `explicit` par acteur, sans toucher aux accords ni à `levelSince`.
 * `false` si la ligne a bougé depuis la lecture (garde optimiste) : l'appelant relit.
 */
async function reaffirmAutomaticAcquaintance(
  db: UserRelationDb,
  row: UserRelationRow,
  pair: RelationPairKey,
  at: Date,
): Promise<boolean> {
  const passages: WrittenTransition[] = [
    { actorId: pair.userLowId, from: 'ACQUAINTANCE', to: 'ACQUAINTANCE', at, cause: 'explicit' },
    { actorId: pair.userHighId, from: 'ACQUAINTANCE', to: 'ACQUAINTANCE', at, cause: 'explicit' },
  ];
  const { count } = await db.userRelation.updateMany({
    where: { id: row.id, grantedByLow: row.grantedByLow, grantedByHigh: row.grantedByHigh },
    data: {
      transitions: { set: compactRelationTransitions([...(row.transitions ?? []), ...passages], row.origin) as WrittenTransition[] },
    },
  });
  return count > 0;
}

const readPair = (db: UserRelationDb, pair: RelationPairKey) =>
  db.userRelation.findUnique({ where: { userLowId_userHighId: pair } });

const dropOutlivesAcceptance = (row: UserRelationRow, acceptedAt: Date | null): boolean =>
  (row.transitions ?? []).some(
    (t) =>
      isRelationDrop({ from: parseRelationLevel(t.from), to: parseRelationLevel(t.to) }) &&
      (acceptedAt === null || !(t.at instanceof Date) || t.at.getTime() >= acceptedAt.getTime()),
  );

const atLeast = (grants: Grants, level: RelationLevel): Grants => ({
  low: maxRelationLevel(grants.low, level),
  high: maxRelationLevel(grants.high, level),
});

const atLeastFriend = (grants: Grants): Grants => atLeast(grants, 'FRIEND');

const hasRecordedDrop = (row: UserRelationRow): boolean =>
  (row.transitions ?? []).some((t) => isRelationDrop({ from: parseRelationLevel(t.from), to: parseRelationLevel(t.to) }));

export type FriendshipBackfillPlan = 'create' | 'raise' | 'keep';

/** Ce que le rattrapage ferait d'une paire, sans rien écrire (le `dryRun` le compte). */
export function friendshipBackfillPlan(row: UserRelationRow | null, acceptedAt: Date | null): FriendshipBackfillPlan {
  if (!row) return 'create';
  if (dropOutlivesAcceptance(row, acceptedAt)) return 'keep';
  const current = grantsOf(row);
  const target = atLeastFriend(current);
  return target.low === current.low && target.high === current.high ? 'keep' : 'raise';
}

/**
 * Ce que `recordAcquaintance` ferait d'une paire, sans rien écrire (#13932) : le
 * rattrapage saute une paire `keep` plutôt que de l'évaluer pour rendre
 * « inchangé ». `keep` = déjà au moins Connaissance des deux côtés, ou une baisse
 * gravée que la Connaissance automatique respecte sans condition.
 */
export function acquaintancePlan(row: UserRelationRow | null): FriendshipBackfillPlan {
  if (!row) return 'create';
  if (hasRecordedDrop(row)) return 'keep';
  const current = grantsOf(row);
  const target = atLeast(current, 'ACQUAINTANCE');
  return target.low === current.low && target.high === current.high ? 'keep' : 'raise';
}

/** La ligne telle que le rattrapage la laisserait : le `dryRun` enchaîne les demandes d'une même paire dessus. */
export function friendshipBackfillProjection(
  row: UserRelationRow | null,
  pair: RelationPairKey,
  acceptedAt: Date | null,
): UserRelationRow | null {
  const plan = friendshipBackfillPlan(row, acceptedAt);
  if (plan === 'keep') return row;
  if (plan === 'create' || !row) return { id: 'dry-run', ...pair, grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND', transitions: [] };
  const target = atLeastFriend(grantsOf(row));
  return { ...row, grantedByLow: target.low, grantedByHigh: target.high };
}

async function raiseTo(
  db: UserRelationDb,
  pair: RelationPairKey,
  params: {
    origin: RelationOrigin;
    at: Date;
    level: RelationLevel;
    respectDropsSince?: { acceptedAt: Date | null };
    refuseAfterAnyDrop?: boolean;
    cause?: RelationTransitionCause;
    reaffirmAutomaticAcquaintance?: boolean;
  },
): Promise<RelationWriteOutcome> {
  const cause = params.cause ?? 'explicit';
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const row = await readPair(db, pair);
    if (!row) {
      if ((await createRow(db, pair, { ...params, cause })) === 'created') return 'created';
      continue;
    }
    if (params.refuseAfterAnyDrop && hasRecordedDrop(row)) return 'unchanged';
    if (params.respectDropsSince && dropOutlivesAcceptance(row, params.respectDropsSince.acceptedAt)) return 'unchanged';
    const current = grantsOf(row);
    const target = atLeast(current, params.level);
    if (target.low === current.low && target.high === current.high) {
      // Acceptation d'une demande de Connaissance sur une Connaissance automatique
      // (#14608, N14) : les accords ne bougent pas, mais le consentement devient
      // explicite — un refus de la préférence ne doit plus l'effacer.
      if (params.reaffirmAutomaticAcquaintance && params.level === 'ACQUAINTANCE' && isAutomaticAcquaintance(row)) {
        if (await reaffirmAutomaticAcquaintance(db, row, pair, params.at)) return 'unchanged';
        continue; // Garde optimiste manquée : la boucle relit et réessaie.
      }
      return 'unchanged';
    }
    if (await moveTo(db, row, pair, target, params.at, null, cause)) return 'raised';
  }
  throw new Error('userRelationWriter: la paire change sans cesse, abandon après plusieurs reprises');
}

/**
 * Une demande est ACCEPTÉE : les deux accords valent FRIEND au moins.
 */
export async function recordFriendship(
  db: UserRelationDb,
  params: { userA: string; userB: string; origin: RelationOrigin; at: Date },
): Promise<RelationWriteOutcome> {
  return recordLevel(db, { ...params, level: 'FRIEND' });
}

/**
 * Une demande de cran est ACCEPTÉE (#13933) : les deux accords valent `level` au
 * moins. Monte, ne baisse jamais — accepter une vieille demande sur un lien déjà
 * plus haut ne change rien.
 */
export async function recordLevel(
  db: UserRelationDb,
  params: { userA: string; userB: string; level: RelationLevel; origin: RelationOrigin; at: Date },
): Promise<RelationWriteOutcome> {
  const pair = pairOf(params.userA, params.userB);
  if (!pair) return 'ignored';
  return raiseTo(db, pair, { origin: params.origin, at: params.at, level: params.level, reaffirmAutomaticAcquaintance: true });
}

/**
 * La Connaissance AUTOMATIQUE (#13932) : les deux accords valent ACQUAINTANCE au
 * moins. Monte, ne baisse jamais : une paire déjà Ami, Proche ou Sang n'est pas
 * touchée. Une baisse gravée dans l'historique (sortie volontaire, RG-07) est
 * RESPECTÉE sans condition de date — un lien que l'une des personnes a défait ne
 * renaît pas parce que les échanges continuent.
 */
export async function recordAcquaintance(
  db: UserRelationDb,
  params: { userA: string; userB: string; at: Date },
): Promise<RelationWriteOutcome> {
  const pair = pairOf(params.userA, params.userB);
  if (!pair) return 'ignored';
  return raiseTo(db, pair, { origin: 'auto-acquaintance', at: params.at, level: 'ACQUAINTANCE', refuseAfterAnyDrop: true, cause: 'auto-acquaintance' });
}

/**
 * Les DEUX accords redescendent à `level` au plus (#13933) — la rupture d'une
 * demande acceptée : Proche retombe à Ami, Ami quitte le cercle. SILENCIEUX, et
 * ne relève jamais un accord déjà plus bas. `cooldownFor` pose sur l'AUTRE le
 * cool-down de 30 jours (RG-08), dans la même écriture.
 */
export async function lowerPair(
  db: UserRelationDb,
  params: { userA: string; userB: string; level: RelationLevel; at: Date; cooldownFor?: CooldownWrite; cause?: RelationTransitionCause },
): Promise<RelationResetOutcome> {
  const pair = pairOf(params.userA, params.userB);
  if (!pair) return 'ignored';

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const row = await readPair(db, pair);
    if (!row) return 'unchanged';
    const current = grantsOf(row);
    const target: Grants = { low: minRelationLevel(current.low, params.level), high: minRelationLevel(current.high, params.level) };
    if (target.low === current.low && target.high === current.high) return 'unchanged';
    if (await moveTo(db, row, pair, target, params.at, params.cooldownFor ?? null, params.cause ?? 'explicit')) return 'reset';
  }
  throw new Error('lowerPair: la paire change sans cesse, abandon après plusieurs reprises');
}

/**
 * L'amitié est défaite : les deux accords reviennent à PUBLIC, sans bruit.
 */
export async function resetFriendship(
  db: UserRelationDb,
  params: { userA: string; userB: string; at: Date; cause?: RelationTransitionCause },
): Promise<RelationResetOutcome> {
  return lowerPair(db, { ...params, level: 'PUBLIC' });
}

/**
 * La Connaissance AUTOMATIQUE retirée par le SYSTÈME (#14406, audit #14464 C2) :
 * l'une des deux personnes refuse que Meeshy en crée. Les deux accords reviennent
 * à PUBLIC, en silence, et SANS rien graver dans l'historique : ce n'est la sortie
 * volontaire de personne, et `hasRecordedDrop` ne doit pas l'attribuer aux deux.
 * L'annulation est donc RÉVERSIBLE : la préférence rallumée, la Connaissance
 * renaît au calcul suivant. Seule une Connaissance AUTOMATIQUE et restée telle
 * quelle est touchée (`isAutomaticAcquaintance` : la cause des derniers passages,
 * jamais l'`origin`) ; l'écriture est gardée par les accords relus.
 */
export async function withdrawAutoAcquaintance(
  db: UserRelationDb,
  params: { userA: string; userB: string; at: Date },
): Promise<RelationResetOutcome> {
  const pair = pairOf(params.userA, params.userB);
  if (!pair) return 'ignored';
  const row = await readPair(db, pair);
  if (!isAutomaticAcquaintance(row) || !row) return 'unchanged';
  const { count } = await db.userRelation.updateMany({
    where: { id: row.id, grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' },
    data: { grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC', levelSince: params.at },
  });
  return count > 0 ? 'reset' : 'unchanged';
}

export type RelationLowerOutcome = 'lowered' | 'unchanged' | 'not-a-drop' | 'ignored';

/**
 * UNE personne baisse SON accord (#13933) : sortie (`PUBLIC`) ou baisse. Silencieux
 * (RG-07), gravé dans l'historique que rien ne sert, et le cool-down de 30 jours
 * tombe sur l'AUTRE (RG-08 : « l'autre ne peut pas redemander de montée »).
 * Monter par cette porte est refusé (`not-a-drop`) : une montée est une demande.
 */
export async function lowerGrant(
  db: UserRelationDb,
  params: { actorId: string; otherId: string; level: RelationLevel; at: Date; cooldownUntil: Date },
): Promise<RelationLowerOutcome> {
  const pair = pairOf(params.actorId, params.otherId);
  if (!pair) return 'ignored';
  const side = relationSideOf(pair, params.actorId);
  if (!side) return 'ignored';

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const row = await readPair(db, pair);
    const current: Grants = row ? grantsOf(row) : { low: 'PUBLIC', high: 'PUBLIC' };
    const order = compareRelationLevel(params.level, current[side]);
    if (order > 0) return 'not-a-drop';
    if (order === 0 || !row) return 'unchanged';
    const target: Grants = { ...current, [side]: params.level };
    if (await moveTo(db, row, pair, target, params.at, { userId: params.otherId, until: params.cooldownUntil })) return 'lowered';
  }
  throw new Error('lowerGrant: la paire change sans cesse, abandon après plusieurs reprises');
}

/**
 * Le refus (ou l'ignorance) d'une demande retient son ÉMETTEUR de redemander
 * pendant `until` (RG-08). Écrit sur la ligne de la paire, créée à PUBLIC/PUBLIC si
 * la paire n'en a pas encore ; n'écrit jamais d'historique de niveau.
 */
export async function startCooldown(
  db: UserRelationDb,
  params: { userId: string; otherId: string; until: Date; at: Date },
): Promise<void> {
  const pair = pairOf(params.userId, params.otherId);
  if (!pair) return;
  const cooldown = { userId: params.userId, until: params.until };

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const row = await readPair(db, pair);
    if (row) {
      const { count } = await db.userRelation.updateMany({ where: { id: row.id }, data: cooldownColumn(pair, cooldown) });
      if (count > 0) return;
      continue;
    }
    try {
      await db.userRelation.create({
        data: {
          ...pair, grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC', levelSince: params.at, origin: 'request',
          transitions: [], ...cooldownColumn(pair, cooldown),
        },
      });
      return;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }
  throw new Error('startCooldown: la paire change sans cesse, abandon après plusieurs reprises');
}

/**
 * Le rattrapage : la demande acceptée se lit FRIEND (création ou relève), sauf
 * baisse gravée dans l'historique de la paire à la date de l'acceptation ou
 * après. Le nouveau niveau est daté de l'acceptation, à défaut de `now`.
 */
export async function backfillFriendship(
  db: UserRelationDb,
  params: { userA: string; userB: string; acceptedAt: Date | null; now: Date },
): Promise<RelationWriteOutcome> {
  const pair = pairOf(params.userA, params.userB);
  if (!pair) return 'ignored';
  return raiseTo(db, pair, {
    origin: 'backfill-friend',
    at: params.acceptedAt ?? params.now,
    level: 'FRIEND',
    respectDropsSince: { acceptedAt: params.acceptedAt },
  });
}
