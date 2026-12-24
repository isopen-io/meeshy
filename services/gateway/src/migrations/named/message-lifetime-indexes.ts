import type { Db } from 'mongodb';
import type { NamedMigration } from './types';

/**
 * #26334 — l'index du balayage des durées de vie, à poser AVANT de livrer la
 * passerelle qui balaie : sans lui, chaque passe (une par minute) parcourt la
 * collection `Message`. Jamais par `prisma db push` (#9035), qui ne sait pas
 * dire un index PARTIEL.
 *
 * Partiel sur `lifetimeEndsAt` de type date : seuls les messages d'une
 * conversation à durée de vie y entrent, les autres ne coûtent ni place ni
 * écriture. Additive et idempotente.
 */

const COLLECTION = 'Message';
export const MESSAGE_LIFETIME_INDEX = 'Message_lifetimeEndsAt_partial_idx';
const KEY = { lifetimeEndsAt: 1, lifetimeAnnouncedAt: 1 } as const;
const PARTIAL = { lifetimeEndsAt: { $type: 'date' } } as const;

async function alreadyThere(db: Db): Promise<boolean> {
  const collections = await db.listCollections({ name: COLLECTION }).toArray();
  if (collections.length === 0) return false;
  const indexes = await db.collection(COLLECTION).listIndexes().toArray();
  return indexes.some((index) => index.name === MESSAGE_LIFETIME_INDEX);
}

export const messageLifetimeIndexes: NamedMigration = {
  name: '2026-12-24-message-lifetime-indexes',
  issue: '#26334',
  summary: 'index partiel de Message sur l’échéance de durée de vie (balayage des messages échus)',
  async run({ db, dryRun, log }) {
    if (await alreadyThere(db)) {
      log(`  ${MESSAGE_LIFETIME_INDEX} : déjà posé`);
      return;
    }
    if (dryRun) {
      log(`  poserait l'index partiel ${MESSAGE_LIFETIME_INDEX}`);
      return;
    }
    await db.collection(COLLECTION).createIndex(KEY, { name: MESSAGE_LIFETIME_INDEX, partialFilterExpression: PARTIAL });
    log(`  ${MESSAGE_LIFETIME_INDEX} posé`);
  },
};
