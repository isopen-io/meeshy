/**
 * L'interrupteur des dépôts du Kernel, et ce dont il dépend (#25158, § 6.1). Deux index uniques portent la promesse des
 * dépôts : un seul élément par identifiant, une seule paire par dossier. Ils ne se posent pas au déploiement : la
 * migration nommée #22266 s'en charge, jamais la passerelle. Tant que l'un manque, ou n'a pas pu se lire, les dépôts
 * restent fermés et le journal du serveur le dit ; ils s'ouvrent d'eux-mêmes une fois la migration jouée.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { KERNEL_CONTACT_SUGGESTION_INDEXES } from '../../migrations/named/kernel-contact-alias-friend-suggestion-indexes';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { loggablePrismaError } from '../../utils/prisma-error-log';
import { kernelDepositsEnabled } from './kernel-deposit-store';

const logger = enhancedLogger.child({ module: 'KernelDeposit' });

const REREAD_EVERY_MS = 60_000;
const REQUIRED = KERNEL_CONTACT_SUGGESTION_INDEXES.filter(({ collection, unique }) => unique && (collection === 'KernelItem' || collection === 'KernelCategoryKey'));

type IndexReader = Pick<PrismaClient, '$runCommandRaw'>;
type Index = { readonly key: object; readonly unique?: boolean; readonly partialFilterExpression?: object };
type Reading = { readonly name: string; readonly held: boolean; readonly error?: unknown };
type Options = { readonly opened?: () => boolean; readonly now?: () => number };
export type KernelDepositGate = { readonly enabled: () => boolean; readonly check: () => Promise<void> };

const holds = (key: object) => (index: Index): boolean =>
  index.unique === true && !index.partialFilterExpression && JSON.stringify(index.key) === JSON.stringify(key);

async function read(prisma: IndexReader, { collection, key }: (typeof REQUIRED)[number]): Promise<Reading> {
  const name = `${collection}(${Object.keys(key).join(', ')})`;
  try {
    const { cursor } = await prisma.$runCommandRaw({ listIndexes: collection }) as unknown as { readonly cursor: { readonly firstBatch: readonly Index[] } };
    return { name, held: cursor.firstBatch.some(holds(key)) };
  } catch (error) {
    // Une collection absente, une base qui ne répond pas : rien n'est prouvé.
    return { name, held: false, error };
  }
}

function openGate(prisma: IndexReader, { opened = kernelDepositsEnabled, now = Date.now }: Options): KernelDepositGate {
  let held = false;
  let readAt = 0;

  const check = async (): Promise<void> => {
    readAt = now();
    const readings = await Promise.all(REQUIRED.map((spec) => read(prisma, spec)));
    held = readings.every((reading) => reading.held);
    if (held || !opened()) return;
    const missing = readings.filter((reading) => !reading.held);
    logger.error('kernel deposits stay closed: unique indexes missing or unreadable, run the named migration #22266',
      loggablePrismaError(missing.find(({ error }) => error)?.error), { missing: missing.map(({ name }) => name) });
  };
  const checkAside = () => void check().catch((error: unknown) => logger.error('kernel deposit indexes not checked', loggablePrismaError(error)));

  checkAside();
  return {
    check,
    enabled: () => {
      if (!opened()) return false;
      if (!held && now() - readAt >= REREAD_EVERY_MS) checkAside();
      return held;
    },
  };
}

const gates = new WeakMap<object, KernelDepositGate>();

/** Un seul par base : les deux jeux de routes lisent le même, relevé au démarrage. */
export function kernelDepositGate(prisma: IndexReader, options: Options = {}): KernelDepositGate {
  const gate = gates.get(prisma) ?? openGate(prisma, options);
  gates.set(prisma, gate);
  return gate;
}
