/**
 * La SÉQUENCE de démarrage de la base — extraite de `server.ts` pour qu'elle
 * soit EXÉCUTABLE par un témoin (#6581).
 *
 * Ce qui vit ici tient en une phrase : **ce qui est un invariant de CHAQUE
 * boot passe HORS de la porte `shouldInitialize()`, ce qui est un ensemencement
 * passe DEDANS.** Cette porte ne s'ouvre que sur une base VIDE — ses six
 * lectures rendent toutes une ligne sur une base saine —, et l'y oublier produit
 * du code MORT qui se lit comme un correctif livré :
 *
 *  · `ensurePostGeoIndex` a payé cette confusion d'un 500 en production le
 *    2026-08-25 (`$geoNear requires a 2d or 2dsphere index`) ;
 *  · `ensureSeedAccountsVerified` la rejouait au premier jet de #6581.
 *
 * Tant que la séquence vivait en ligne dans `initializeServices()`, le seul
 * témoin possible de sa forme était un `grep` sur `server.ts` — une lecture de
 * TEXTE, qui reste verte quand le comportement disparaît. Elle prend donc un
 * CONTRAT (`DatabaseBootstrapSteps`) qu'un double implémente, et l'ordre des
 * appels devient observable.
 *
 * ORDRE, et pourquoi :
 *  1. les invariants de SCHÉMA d'abord — ils s'appliquent à une base déjà
 *     peuplée, donc jamais derrière la porte ;
 *  2. l'ensemencement, derrière la porte, qui n'a de sens que sur une base vide ;
 *  3. la vérification d'e-mail des comptes semés APRÈS l'ensemencement, pour que
 *     la base fraîchement semée et la base héritée passent par le MÊME site ;
 *  4. World Wide (#10000) en dernier : son créateur (`meeshy`) et ses
 *     administrateurs doivent déjà exister, et la production — peuplée, donc
 *     porte fermée — ne l'a pas encore. L'étape n'écrit que sur
 *     `WORLD_SEED_ENABLED=true` (`InitService.ensureWorldConversation`) : en
 *     production, ce drapeau attend le feu vert du porteur ;
 *  5. le compte officiel de l'agent (#24283), sur toute base : il manque aux
 *     bases peuplées, et rien d'autre ne dépend de lui.
 */

export type DatabaseBootstrapSteps = {
  ensurePostGeoIndex(): Promise<void>;
  ensureFriendRequestIndexes(): Promise<void>;
  ensureContactDeltaIndex(): Promise<void>;
  /** La recherche d'un compte sans tenir compte de la casse — facultatif pour les doubles antérieurs. */
  ensureAccountLookupIndexes?(): Promise<void>;
  /** Index de la télémétrie v2 (#10510) — facultatif pour les doubles antérieurs. */
  ensureSocialEventIndexes?(): Promise<void>;
  /**
   * L'index unique PARTIEL du dedup d'envoi (#18621) — facultatif pour les
   * doubles antérieurs. Il est posé ici, hors de la porte, parce que la base
   * qui en a besoin est précisément celle que la porte ne laisse pas passer :
   * une base PEUPLÉE, celle qui porte les messages à ne pas dupliquer.
   */
  ensureMessageDedupIndexes?(): Promise<void>;
  shouldInitialize(): Promise<boolean>;
  initializeDatabase(): Promise<void>;
  ensureSeedAccountsVerified(): Promise<void>;
  ensureWorldConversation(): Promise<void>;
  /** Le compte officiel de l'agent (#24283) — facultatif pour les doubles antérieurs. */
  ensureOfficialAgentAccount?(): Promise<void>;
};

export type BootstrapLogger = { info(message: string): void };

export type OpenDatabaseLogger = BootstrapLogger & { error(message: string, error?: unknown): void };

const SILENT: BootstrapLogger = { info: () => {} };

type StepFailure = { readonly step: string; readonly error: unknown };

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Toutes les étapes tombées pendant un démarrage — jamais la première seule. */
export class DatabaseBootstrapError extends AggregateError {
  constructor(failures: readonly StepFailure[]) {
    super(
      failures.map(({ error }) => error),
      failures.map(({ step, error }) => `${step} : ${messageOf(error)}`).join(' ; '),
    );
    this.name = 'DatabaseBootstrapError';
  }
}

async function seedWhenEmpty(steps: DatabaseBootstrapSteps, logger: BootstrapLogger): Promise<void> {
  if (!(await steps.shouldInitialize())) {
    logger.info('✅ Database already initialized, skipping initialization');
    return;
  }
  logger.info(
    process.env.FORCE_DB_RESET === 'true'
      ? '🔄 FORCE_DB_RESET=true - Database will be completely reset and reinitialized'
      : '🔧 Database initialization required, starting...',
  );
  await steps.initializeDatabase();
  logger.info('✅ Database initialization completed successfully');
}

/**
 * Chaque étape s'exécute, quoi qu'il arrive aux autres (#26452) : elles ne se
 * servent pas l'une de l'autre, et l'index du dédoublonnage d'envoi n'a pas à
 * dépendre de celui du carnet d'adresses. L'ordre reste celui de l'en-tête.
 */
export async function bootstrapDatabase(
  steps: DatabaseBootstrapSteps,
  logger: BootstrapLogger = SILENT,
): Promise<void> {
  const sequence: ReadonlyArray<readonly [string, () => Promise<void> | undefined]> = [
    ['ensurePostGeoIndex', () => steps.ensurePostGeoIndex()],
    ['ensureFriendRequestIndexes', () => steps.ensureFriendRequestIndexes()],
    ['ensureContactDeltaIndex', () => steps.ensureContactDeltaIndex()],
    ['ensureAccountLookupIndexes', () => steps.ensureAccountLookupIndexes?.()],
    ['ensureSocialEventIndexes', () => steps.ensureSocialEventIndexes?.()],
    ['ensureMessageDedupIndexes', () => steps.ensureMessageDedupIndexes?.()],
    ['ensemencement', () => seedWhenEmpty(steps, logger)],
    ['ensureSeedAccountsVerified', () => steps.ensureSeedAccountsVerified()],
    ['ensureWorldConversation', () => steps.ensureWorldConversation()],
    ['ensureOfficialAgentAccount', () => steps.ensureOfficialAgentAccount?.()],
  ];

  const failures: StepFailure[] = [];
  for (const [step, run] of sequence) {
    try {
      await run();
    } catch (error) {
      failures.push({ step, error });
    }
  }
  if (failures.length > 0) throw new DatabaseBootstrapError(failures);
}

export type OpenDatabaseOptions = {
  /** Une lecture quelconque : elle dit si la base répond, rien d'autre. */
  readonly probe: () => Promise<unknown>;
  readonly steps: DatabaseBootstrapSteps;
  readonly logger: OpenDatabaseLogger;
  /** Hors développement : sans base, ne pas démarrer. */
  readonly required: boolean;
};

/**
 * Deux échecs, deux issues.
 *
 * Base INJOIGNABLE : rien ne peut être servi. Hors développement on lève, le
 * processus sort, et `restart: unless-stopped` réessaie jusqu'à ce que la base
 * réponde — au lieu d'un service qui dit « development mode » en production et
 * qui n'a posé ni index ni compte.
 *
 * Étape en échec sur une base qui RÉPOND : le service démarre. Couper toute la
 * messagerie pour un index manquant coûterait plus que l'index ; l'erreur nomme
 * les étapes et ce qu'elles laissent sans garantie.
 */
export async function openDatabase({ probe, steps, logger, required }: OpenDatabaseOptions): Promise<void> {
  try {
    logger.info('🔍 Testing database connection...');
    await probe();
    logger.info('✓ Database connected successfully');
  } catch (error) {
    logger.error('✗ Base de données injoignable (vérifier DATABASE_URL, puis que MongoDB est démarrée)', error);
    if (required) throw error;
    logger.info('⚠️ Développement : la passerelle continue sans base');
    return;
  }

  try {
    await bootstrapDatabase(steps, logger);
  } catch (error) {
    logger.error('❌ La passerelle démarre, mais des étapes de la base ont échoué — leurs garanties manquent', error);
  }
}
