import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { nommerLesTeteATete } from '../../services/friendship/addressBookName';
import { logError, logWarn } from '../../utils/logger';
import { sendSuccess, sendBadRequest, sendUnauthorized, sendInternalError } from '../../utils/response.js';
import { normalizeContacts, MAX_CONTACTS_PER_SYNC } from '../../utils/contact-identifiers';
import {
  countContactIdentifiers,
  refuseContactIdentifierBudget,
  spendContactIdentifierBudget,
} from '../../utils/contact-identifier-budget';
import { ContactDirectoryService, type SyncMode } from '../../services/ContactDirectoryService';
import type { AuthenticatedRequest } from '../users/types';
import { EngagementService } from '../../services/engagement/EngagementService';

/** Tolérance d'horloge cliente pour `syncStartedAt` — au-delà, 400. */
const TOLERANCE_HORLOGE_MS = 5_000;

function acteur(request: FastifyRequest): string | null {
  const ctx = (request as AuthenticatedRequest).authContext;
  return ctx?.isAuthenticated && ctx.registeredUser ? (ctx.userId ?? null) : null;
}

/**
 * La synchronisation — SITE UNIQUE, partagé par `PUT`, `PATCH` et l'alias.
 *
 * Le `mode` ne se lit plus dans le corps : il est passé par l'appelant, qui le
 * tient de son VERBE. L'alias historique le tient, lui, de son champ de corps —
 * c'est son contrat, et il ne change pas.
 */
export async function synchroniser(
  fastify: FastifyInstance,
  request: FastifyRequest,
  reply: FastifyReply,
  mode: SyncMode
): Promise<unknown> {
  try {
    // Horloge serveur à la RÉCEPTION — avant tout upsert. Toujours renvoyée, et
    // filigrane par défaut d'un lot unique final.
    const receivedAt = new Date();

    const moi = acteur(request);
    if (!moi) return sendUnauthorized(reply, 'Authentication required');

    const body = (request.body ?? {}) as {
      contacts?: unknown;
      defaultCountry?: unknown;
      syncStartedAt?: unknown;
      isFinalBatch?: unknown;
    };

    if (!Array.isArray(body.contacts)) return sendBadRequest(reply, 'Invalid contacts payload');

    let syncStartedAt: Date | undefined;
    if (typeof body.syncStartedAt === 'string') {
      const parsed = new Date(body.syncStartedAt);
      if (Number.isNaN(parsed.getTime())) return sendBadRequest(reply, 'Invalid syncStartedAt');
      if (parsed.getTime() > receivedAt.getTime() + TOLERANCE_HORLOGE_MS) {
        return sendBadRequest(reply, 'syncStartedAt is in the future');
      }
      syncStartedAt = parsed;
    }

    const isFinalBatch = typeof body.isFinalBatch === 'boolean' ? body.isFinalBatch : undefined;
    const parLots = syncStartedAt !== undefined || isFinalBatch !== undefined;

    const totalContacts = body.contacts.length;
    const contacts = normalizeContacts(body.contacts, body.defaultCountry as string | undefined);

    const budget = await spendContactIdentifierBudget(fastify, moi, countContactIdentifiers(contacts));
    if (!budget.allowed) return refuseContactIdentifierBudget(reply, budget.retryAfter);

    const tronque = totalContacts > MAX_CONTACTS_PER_SYNC;
    if (tronque) {
      logWarn(
        fastify.log,
        `[DIR-CONTACTS] Lot tronqué à ${MAX_CONTACTS_PER_SYNC} contacts (reçus: ${totalContacts}) — le client doit paginer le reste`
      );
    }

    // Un lot tronqué ne PURGE jamais — ni par `contactKey notIn`, ni par le
    // filigrane. `normalizeContacts` jette des fiches en silence : aucun lot ne
    // les a touchées, donc les purger amputerait le carnet de données qu'aucun
    // envoi n'a reçues. Un lot tronqué ne peut donc jamais être FINAL, quoi que
    // le client demande.
    const modeEffectif: SyncMode = !parLots && tronque ? 'merge' : mode;

    const service = new ContactDirectoryService(fastify.prisma);
    const result = await service.sync({
      ownerId: moi,
      contacts,
      mode: modeEffectif,
      syncStartedAt,
      isFinalBatch: tronque ? false : isFinalBatch,
      receivedAt,
    });

    // `social.contacts_synced` (#8959) — une fois par compte, et seulement si
    // le carnet a réellement reçu au moins une fiche : un lot vide n'a rien
    // synchronisé.
    if (result.synced > 0) {
      new EngagementService(fastify.prisma)
        .recordActivity(moi, 'social.contacts_synced')
        .catch((error: unknown) => logWarn(fastify.log, 'engagement social.contacts_synced failed', error));
    }

    // #21416 — les tête-à-tête déjà ouverts avec un contact tout juste nommé suivent son nom.
    if (result.named.length > 0) {
      void nommerLesTeteATete(fastify, { ownerId: moi, friendIds: result.named })
        .catch((error: unknown) => logWarn(fastify.log, 'direct conversations not named after reconciliation', error));
    }

    return sendSuccess(reply, {
      totalContacts,
      processedContacts: contacts.length,
      syncedCount: result.synced,
      matchedCount: result.matched,
      removedCount: result.removed,
      syncStartedAt: receivedAt.toISOString(),
      // Le filigrane de RELECTURE : ce que le client passera en `updatedSince`
      // pour ne relire QUE ce qui a bougé. Il remplace la relecture complète
      // qui suivait chaque synchronisation.
      appliedAt: new Date().toISOString(),
    });
  } catch (error) {
    logError(fastify.log, '[DIR-CONTACTS] Error syncing directory', error);
    return sendInternalError(reply, 'Failed to sync contacts');
  }
}
