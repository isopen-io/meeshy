import type { Db } from 'mongodb';
import { LIFETIME_TO_ANNOUNCE } from '../../services/messaging/lapsedMessages';
import type { NamedMigration } from './types';

/**
 * #26334 — l'index du balayage des durées de vie, à poser AVANT de livrer la
 * passerelle qui balaie : sans lui, chaque passe (une par minute) parcourt la
 * collection `Message`. Jamais par `prisma db push` (#9035), qui ne sait pas
 * dire un index PARTIEL.
 *
 * Partiel : seuls y entrent les messages d'une conversation à durée de vie dont
 * la fin reste à annoncer. Les autres ne coûtent ni place ni écriture, et ni les
 * échus conservés ni les supprimés n'allongent une passe. Son expression EST
 * celle que le balayage demande : `services/messaging/lapsedMessages.ts` dit
 * pourquoi. Additive et idempotente.
 */

const COLLECTION = 'Message';
export const MESSAGE_LIFETIME_INDEX = {
  name: 'Message_lifetimeEndsAt_partial_idx',
  key: { lifetimeEndsAt: 1 },
  partialFilterExpression: LIFETIME_TO_ANNOUNCE,
} as const;

async function alreadyThere(db: Db): Promise<boolean> {
  const collections = await db.listCollections({ name: COLLECTION }).toArray();
  if (collections.length === 0) return false;
  const indexes = await db.collection(COLLECTION).listIndexes().toArray();
  return indexes.some((index) => index.name === MESSAGE_LIFETIME_INDEX.name);
}

export const messageLifetimeIndexes: NamedMigration = {
  name: '2026-12-24-message-lifetime-indexes',
  issue: '#26334',
  summary: 'index partiel de Message sur l’échéance de durée de vie (balayage des messages échus)',
  async run({ db, dryRun, log }) {
    const { name, key, partialFilterExpression } = MESSAGE_LIFETIME_INDEX;
    if (await alreadyThere(db)) {
      log(`  ${name} : déjà posé`);
      return;
    }
    if (dryRun) {
      log(`  poserait l'index partiel ${name}`);
      return;
    }
    await db.collection(COLLECTION).createIndex(key, { name, partialFilterExpression });
    log(`  ${name} posé`);
  },
};
