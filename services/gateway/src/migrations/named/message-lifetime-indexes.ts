import { LIFETIME_TO_ANNOUNCE } from '../../services/messaging/lapsedMessages';
import { layPartialIndex } from './declared-indexes';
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

export const MESSAGE_LIFETIME_INDEX = {
  name: 'Message_lifetimeEndsAt_partial_idx',
  key: { lifetimeEndsAt: 1 },
  partialFilterExpression: LIFETIME_TO_ANNOUNCE,
} as const;

export const messageLifetimeIndexes: NamedMigration = {
  name: '2026-12-24-message-lifetime-indexes',
  issue: '#26334',
  summary: 'index partiel de Message sur l’échéance de durée de vie (balayage des messages échus)',
  run: ({ db, dryRun, log }) => layPartialIndex({ db, dryRun, log, collection: 'Message', index: MESSAGE_LIFETIME_INDEX }),
};
