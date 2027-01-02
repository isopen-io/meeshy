/**
 * `POST /account/deletion/resolve` — la porte qui remplace trois `GET` mutants (#4183).
 *
 * Ce qui la distingue de ce qu'elle remplace, et que ces témoins attestent :
 * le jeton PÉRIME, les essais se COMPTENT, et la réponse dit ce que la
 * suppression fait RÉELLEMENT — le compte est désactivé et daté, rien n'est
 * purgé, contrairement à ce qu'affirmait la page rendue.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';
import crypto from 'crypto';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn() }) },
}));

jest.mock('../../../socketio/disconnectRevokedSessions', () => ({
  disconnectRevokedSessions: jest.fn(async () => 0),
}));

const cutTogetherWhere = jest.fn(async (_scope: unknown) => undefined);
jest.mock('../../../services/together/togetherDeps', () => ({
  cutTogetherWhere: (scope: unknown) => cutTogetherWhere(scope),
}));

jest.mock('../../../utils/password-hash', () => ({
  hashPassword: jest.fn(async () => '$2b$12$hash-de-test'),
}));

// #20805 — la sortie du compte capture l'audience AVANT l'écriture et l'efface APRÈS ; le relais réel est témoigné ailleurs (`accountExitLive.test.ts`).
const mockExitJournal: string[] = [];
jest.mock('../../../services/relations/accountExitLive', () => ({
  accountExitDepsOf: () => ({}),
  withAccountExit: async (_deps: unknown, userId: string, steps: { write: () => Promise<unknown>; afterWrite?: () => Promise<void>; forget: boolean }) => {
    mockExitJournal.push(`capture:${userId}`);
    const written = await steps.write();
    if (steps.afterWrite) await steps.afterWrite();
    mockExitJournal.push(`clear:${userId}:${steps.forget}`);
    return written;
  },
}));

const mockRevokeJournal: string[] = [];
const mockRevokeTeamSharesOf = jest.fn(async (_prisma: unknown, params: { userId: string; now: Date }) => {
  mockRevokeJournal.push(`revoked:${params.userId}`);
});
jest.mock('../../../services/relations/teamShareGrant', () => ({
  revokeTeamSharesOf: mockRevokeTeamSharesOf,
}));

import { accountDeletionRoutes, MAX_RESOLVE_ATTEMPTS } from '../../../routes/account-deletion';

const PREFIXE = '/api/v1/account/deletion';
// Un vrai identifiant de compte : la purge refuse tout ce qui n'est pas un ObjectId (#14448).
const USER_ID = '507f1f77bcf86cd799439aaa';
const JETON = 'un-jeton-de-courriel';
const HASH = crypto.createHash('sha256').update(JETON).digest('hex');

type EtatDemande = {
  status: string;
  tokenExpiresAt: Date | null;
  resolveAttempts?: number;
};

function buildApp(etat: EtatDemande | null) {
  let ligne = etat
    ? { id: 'req-1', userId: USER_ID, resolveAttempts: 0, confirmTokenHash: HASH, cancelTokenHash: HASH, ...etat }
    : null;
  const ecritures: Array<Record<string, unknown>> = [];

  const prisma = {
    accountDeletionRequest: {
      findFirst: jest.fn(async () => ligne),
      update: jest.fn(async ({ data }: { data: Record<string, any> }) => {
        ecritures.push(data);
        if (ligne) {
          for (const [champ, valeur] of Object.entries(data)) {
            if (valeur && typeof valeur === 'object' && 'increment' in valeur) {
              (ligne as any)[champ] = ((ligne as any)[champ] ?? 0) + valeur.increment;
            } else {
              (ligne as any)[champ] = valeur;
            }
          }
        }
        return ligne ?? {};
      }),
    },
    user: {
      findUnique: jest.fn(async () => ({ isActive: false })),
      update: jest.fn(async (a: unknown) => { ecritures.push({ user: a }); return {}; }),
      updateMany: jest.fn(async (a: unknown) => { ecritures.push({ userAnonymize: a }); return { count: 1 }; }),
    },
    userSession: { deleteMany: jest.fn(async (_a: unknown) => ({ count: 0 })) },
    // #20688 — l'annulation efface les alertes de proximité avant de rendre le compte ; la purge,
    // sans `notification.deleteMany`, s'arrête au même endroit qu'avant.
    notification: { findRaw: jest.fn(async (_a: unknown) => []) },
    pushToken: { deleteMany: jest.fn(async (_a: unknown) => ({ count: 0 })) },
    userVoiceModel: { deleteMany: jest.fn(async (_a: unknown) => ({ count: 0 })) },
    userRelation: { deleteMany: jest.fn(async (_a: unknown) => ({ count: 0 })) },
    pairInteractionDay: { deleteMany: jest.fn(async (_a: unknown) => ({ count: 0 })) },
    friendSuggestion: { deleteMany: jest.fn(async (_a: unknown) => ({ count: 0 })) },
    contactAlias: { deleteMany: jest.fn(async (_a: unknown) => ({ count: 0 })) },
    relationFeatureSetting: {
      deleteMany: jest.fn(async (_a: unknown) => ({ count: 0 })),
      updateMany: jest.fn(async (a: unknown) => { ecritures.push({ partages: a }); return { count: 0 }; }),
    },
    friendRequest: { deleteMany: jest.fn(async (_a: unknown) => ({ count: 0 })) },
    conversationShareLink: {
      findMany: jest.fn(async (_a: unknown) => [] as Array<{ id: string }>),
      deleteMany: jest.fn(async (_a: unknown) => ({ count: 0 })),
    },
  };

  return { prisma, ecritures, ligne: () => ligne };
}

async function monter(prisma: unknown): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma as never);
  app.decorate('redis', undefined as never);
  app.decorate('socketIOHandler', {} as never);
  await app.register(accountDeletionRoutes, { prefix: PREFIXE });
  await app.ready();
  return app;
}

const dans = (ms: number) => new Date(Date.now() + ms);

describe('POST /account/deletion/resolve — le jeton PÉRIME', () => {
  it('refuse en 410 un jeton dont la date est passée', async () => {
    const { prisma, ecritures } = buildApp({ status: 'PENDING_EMAIL_CONFIRMATION', tokenExpiresAt: dans(-1000) });
    const app = await monter(prisma);

    const res = await app.inject({ method: 'POST', url: `${PREFIXE}/resolve`, payload: { token: JETON, action: 'confirm' } });

    expect(res.statusCode).toBe(410);
    // L'enveloppe du dépôt est PLATE : `code` à la racine, `error` en chaîne.
    // Un témoin qui lirait `error.code` passerait sur un handler qui compose
    // un objet imbriqué — que le schéma retirerait ensuite en silence.
    expect(res.json().code).toBe('TOKEN_EXPIRED');
    // Un lien mort n'écrit rien du tout.
    expect(ecritures).toEqual([]);

    await app.close();
  });

  it('traite une demande SANS date comme périmée — se tromper vers « le lien est mort » ne coûte qu’une nouvelle demande', async () => {
    const { prisma } = buildApp({ status: 'PENDING_EMAIL_CONFIRMATION', tokenExpiresAt: null });
    const app = await monter(prisma);

    const res = await app.inject({ method: 'POST', url: `${PREFIXE}/resolve`, payload: { token: JETON, action: 'confirm' } });

    expect(res.statusCode).toBe(410);
    await app.close();
  });
});

describe('POST … /resolve — les effets', () => {
  it('confirme et rend la date de fin de grâce', async () => {
    const { prisma } = buildApp({ status: 'PENDING_EMAIL_CONFIRMATION', tokenExpiresAt: dans(3600_000) });
    const app = await monter(prisma);

    const res = await app.inject({ method: 'POST', url: `${PREFIXE}/resolve`, payload: { token: JETON, action: 'confirm' } });

    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.status).toBe('CONFIRMED');
    expect(new Date(d.gracePeriodEndsAt).getTime()).toBeGreaterThan(Date.now());
    expect(d.canCancelUntil).toBe(d.gracePeriodEndsAt);

    await app.close();
  });

  it('consomme le jeton par une valeur UNIQUE, jamais par la constante « used »', async () => {
    const { prisma, ecritures } = buildApp({ status: 'PENDING_EMAIL_CONFIRMATION', tokenExpiresAt: dans(3600_000) });
    const app = await monter(prisma);

    await app.inject({ method: 'POST', url: `${PREFIXE}/resolve`, payload: { token: JETON, action: 'confirm' } });

    // `confirmTokenHash` porte `@unique` : y écrire une constante ferait entrer
    // la DEUXIÈME demande résolue de la base en collision sur l'index.
    const marque = ecritures.find((e) => 'confirmTokenHash' in e)?.confirmTokenHash;
    expect(marque).not.toBe('used');
    expect(String(marque)).toContain('req-1');

    await app.close();
  });

  it('annule depuis n’importe quel état vivant, y compris après expiration de la grâce', async () => {
    for (const statut of ['PENDING_EMAIL_CONFIRMATION', 'CONFIRMED', 'GRACE_PERIOD_EXPIRED']) {
      const { prisma } = buildApp({ status: statut, tokenExpiresAt: dans(3600_000) });
      const app = await monter(prisma);

      const res = await app.inject({ method: 'POST', url: `${PREFIXE}/resolve`, payload: { token: JETON, action: 'cancel' } });

      expect(res.statusCode).toBe(200);
      expect(res.json().data.status).toBe('CANCELLED');
      await app.close();
    }
  });

  it('RÉACTIVE un compte déjà désactivé — sinon l’annulation laisse la personne dehors', async () => {
    // Après l'expiration de la grâce, le job de maintenance a déjà posé
    // `isActive: false`. Une annulation qui « réussit » sans rendre le compte
    // serait pire qu'un refus : elle affirme avoir tout remis en état.
    const { prisma, ecritures } = buildApp({ status: 'GRACE_PERIOD_EXPIRED', tokenExpiresAt: dans(3600_000) });
    const app = await monter(prisma);

    await app.inject({ method: 'POST', url: `${PREFIXE}/resolve`, payload: { token: JETON, action: 'cancel' } });

    const reactivation = ecritures.find((e) => 'user' in e) as { user: { data: Record<string, unknown> } } | undefined;
    expect(reactivation?.user.data).toMatchObject({ isActive: true, deletedAt: null });

    await app.close();
  });

  it('ÉTEINT les partages du rituel AVANT de rendre le compte : une purge en panne ne les rallume pas au retour (#14924)', async () => {
    const { prisma, ecritures } = buildApp({ status: 'GRACE_PERIOD_EXPIRED', tokenExpiresAt: dans(3600_000) });
    const app = await monter(prisma);

    await app.inject({ method: 'POST', url: `${PREFIXE}/resolve`, payload: { token: JETON, action: 'cancel' } });

    const partages = ecritures.findIndex((e) => 'partages' in e);
    const retour = ecritures.findIndex((e) => 'user' in e);
    expect(partages).toBeGreaterThanOrEqual(0);
    expect(partages).toBeLessThan(retour);
    expect((ecritures[partages] as { partages: unknown }).partages).toEqual({
      where: { OR: [{ ownerId: USER_ID }, { otherId: USER_ID }] },
      data: { listeningTitleShared: false, locationShared: false, locationHistoryShared: false, proximityShared: false, bloodBundleAcceptedAt: null, bloodBundleVersion: null },
    });

    await app.close();
  });

  it('DIT que tout est purgé — les quatre catégories promises le sont (#5691)', async () => {
    const { prisma } = buildApp({ status: 'GRACE_PERIOD_EXPIRED', tokenExpiresAt: dans(3600_000) });
    const app = await monter(prisma);

    const res = await app.inject({ method: 'POST', url: `${PREFIXE}/resolve`, payload: { token: JETON, action: 'purge' } });

    expect(res.statusCode).toBe(200);
    // `purge` n'est atteignable qu'au statut GRACE_PERIOD_EXPIRED, posé par la
    // passe automatique qui a déjà purgé données isolées/messages/médias ;
    // l'identité l'est ici, en défense en profondeur du même geste — les
    // quatre catégories promises par `privacy.json` sont donc purgées.
    expect(res.json().data.dataPurged).toBe(true);
    expect(res.json().data.status).toBe('COMPLETED');
    // #17022 — le compte n'existe plus : ses séances « ensemble » s'arrêtent dans ce geste.
    expect(cutTogetherWhere).toHaveBeenCalledWith({ userId: expect.any(String) });

    await app.close();
  });

  it("#20805 — la purge capture l'audience de l'écoute AVANT d'écrire le compte, et l'efface APRÈS, pour de bon", async () => {
    const { prisma } = buildApp({ status: 'GRACE_PERIOD_EXPIRED', tokenExpiresAt: dans(3600_000) });
    const update = prisma.user.update;
    prisma.user.update = jest.fn(async (a: unknown) => { mockExitJournal.push('written'); return update(a); });
    mockExitJournal.length = 0;
    const app = await monter(prisma);

    const res = await app.inject({ method: 'POST', url: `${PREFIXE}/resolve`, payload: { token: JETON, action: 'purge' } });

    expect(res.statusCode).toBe(200);
    expect(mockExitJournal.slice(0, 3)).toEqual([`capture:${USER_ID}`, 'written', `clear:${USER_ID}:true`]);
    await app.close();
  });

  it('#17991 — la purge immédiate éteint les accords hors rituel avant la purge des données isolées', async () => {
    const { prisma } = buildApp({ status: 'GRACE_PERIOD_EXPIRED', tokenExpiresAt: dans(3600_000) });
    mockRevokeJournal.length = 0;
    mockRevokeTeamSharesOf.mockClear();
    const deleteManySessions = prisma.userSession.deleteMany;
    prisma.userSession.deleteMany = jest.fn(async (a: unknown) => { mockRevokeJournal.push('purge'); return deleteManySessions(a); });
    const app = await monter(prisma);

    const res = await app.inject({ method: 'POST', url: `${PREFIXE}/resolve`, payload: { token: JETON, action: 'purge' } });

    expect(res.statusCode).toBe(200);
    expect(mockRevokeTeamSharesOf).toHaveBeenCalledTimes(1);
    const params = mockRevokeTeamSharesOf.mock.calls[0]?.[1] as { userId: string; now: unknown } | undefined;
    expect(params?.userId).toBe(USER_ID);
    expect(params?.now).toBeInstanceOf(Date);
    expect(mockRevokeJournal).toEqual([`revoked:${USER_ID}`, 'purge']);

    await app.close();
  });

  it('purge les tables ISOLÉES (sessions, profil vocal, liens) en défense en profondeur (#3632)', async () => {
    const { prisma } = buildApp({ status: 'GRACE_PERIOD_EXPIRED', tokenExpiresAt: dans(3600_000) });
    const app = await monter(prisma);

    const res = await app.inject({ method: 'POST', url: `${PREFIXE}/resolve`, payload: { token: JETON, action: 'purge' } });

    expect(res.statusCode).toBe(200);
    expect(prisma.userSession.deleteMany).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    expect(prisma.pushToken.deleteMany).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    expect(prisma.userVoiceModel.deleteMany).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    // #10492 — les liens du compte sont LUS, leurs invités révoqués, puis supprimés.
    expect(prisma.conversationShareLink.findMany).toHaveBeenCalledWith({ where: { createdBy: USER_ID }, select: { id: true } });

    await app.close();
  });

  it('anonymise l’identité (`User.username`/`email`/…) en défense en profondeur (#5691)', async () => {
    const { prisma } = buildApp({ status: 'GRACE_PERIOD_EXPIRED', tokenExpiresAt: dans(3600_000) });
    const app = await monter(prisma);

    const res = await app.inject({ method: 'POST', url: `${PREFIXE}/resolve`, payload: { token: JETON, action: 'purge' } });

    expect(res.statusCode).toBe(200);
    const [{ where, data }] = (prisma.user.updateMany as jest.Mock).mock.calls[0] as [{ where: any; data: any }];
    expect(where).toEqual({ id: USER_ID, username: { not: `compte-supprime-${USER_ID}` } });
    expect(data.username).toBe(`compte-supprime-${USER_ID}`);
    expect(data.displayName).toBeNull();

    await app.close();
  });

  it('refuse une purge tant que la grâce n’a pas expiré', async () => {
    const { prisma, ecritures } = buildApp({ status: 'CONFIRMED', tokenExpiresAt: dans(3600_000) });
    const app = await monter(prisma);

    const res = await app.inject({ method: 'POST', url: `${PREFIXE}/resolve`, payload: { token: JETON, action: 'purge' } });

    expect(res.statusCode).toBe(410);
    // Aucune écriture sur l'UTILISATEUR — seul le compteur d'essais bouge.
    expect(ecritures.some((e) => 'user' in e)).toBe(false);

    await app.close();
  });
});

describe('POST … /resolve — les essais se comptent', () => {
  it('invalide la demande au plafond d’essais', async () => {
    const { prisma, ligne } = buildApp({ status: 'CONFIRMED', tokenExpiresAt: dans(3600_000), resolveAttempts: MAX_RESOLVE_ATTEMPTS - 1 });
    const app = await monter(prisma);

    // `confirm` sur une demande déjà confirmée : un essai qui ne correspond à
    // aucun état attendu — la seule forme de devinette possible ici.
    const res = await app.inject({ method: 'POST', url: `${PREFIXE}/resolve`, payload: { token: JETON, action: 'confirm' } });

    expect(res.statusCode).toBe(410);
    expect(ligne()?.status).toBe('CANCELLED');
    expect(String(ligne()?.confirmTokenHash)).toContain('revoked');

    await app.close();
  });

  it('ne révoque PAS avant le plafond', async () => {
    const { prisma, ligne } = buildApp({ status: 'CONFIRMED', tokenExpiresAt: dans(3600_000), resolveAttempts: 0 });
    const app = await monter(prisma);

    await app.inject({ method: 'POST', url: `${PREFIXE}/resolve`, payload: { token: JETON, action: 'confirm' } });

    expect(ligne()?.status).toBe('CONFIRMED');
    expect(ligne()?.resolveAttempts).toBe(1);

    await app.close();
  });
});
