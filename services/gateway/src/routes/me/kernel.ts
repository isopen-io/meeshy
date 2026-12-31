/**
 * `/me/kernel/*` — My Kernel, le coffre privé chiffré de bout en bout
 * (conception docs/product/kernel-attachements/conception.md § 6.2).
 *
 * Aucune route ne voit le code ni le contenu : les échanges OPAQUE ne
 * transportent que des messages du protocole, les éléments n'arrivent que
 * chiffrés (manifeste et parts). La session d'ouverture voyage dans l'en-tête
 * `X-Kernel-Session` (15 min glissantes) ; elle ne remplace jamais la session
 * du compte, qui reste exigée (`fastify.authenticate`).
 *
 * Statuts : jamais 401 pour un coffre — les clients lisent 401 comme une session
 * de COMPTE expirée (refresh puis déconnexion, cf. `delete-account.ts`). Un
 * mauvais code rend 400 `KERNEL_WRONG_CODE`, un coffre fermé 403
 * `KERNEL_SESSION_REQUIRED`, une pause 423, un coffre détruit 410.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { KernelServiceError, isKernelFolder, isKernelTarget, kernelOrigin } from '../../services/kernel/KernelVaultService';
import { kernelAttemptContextFrom, partialIp } from '../../services/kernel/kernel-effects';
import type { UnifiedAuthRequest } from '../../middleware/auth';
import type { KernelOpener } from '../../services/kernel/kernel-session';
import { readAlertPosition } from '../../services/kernel/kernel-alert-position';
import { readCodeProof } from '../../services/kernel/kernel-code-trial';
import type { KernelCodeInput, KernelSetupInput } from '../../services/kernel/kernel-setup-input';
import { readableStates } from '../../services/kernel/kernel-kept-store';
import { journalDevice, kernelJournalTypes } from '../../services/kernel/kernel-journal';
import { createKernelFolderThrottle } from '../../services/kernel/kernel-folder-throttle';
import { KERNEL_DESTROY_MAX_PASSWORD_ATTEMPTS, createKernelDestroyAttempts, kernelDestroyRefusal } from '../../services/kernel/kernel-destroy-password';
import { announceWaitingDeposits } from '../../services/kernel/kernel-deposit-notice';
import { forVaultJournal } from '../../services/auth/security-event-view';
import { sendError, sendSuccess } from '../../utils/response.js';
import { validatePagination } from '../../utils/pagination';
import { acceptKernelParts, codeChangeRateLimit, kernelHandler, kernelRuntime, partsArePresent, type KernelRoutesOptions } from './kernel-http';

export type { KernelRoutesOptions };

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

const rows = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? value : []);

const setupInput = (body: Record<string, unknown>): KernelSetupInput => ({
  registrationRecord: str(body.registrationRecord),
  wrappedMasterKey: str(body.wrappedMasterKey),
  categories: rows(body.categories).map((c) => ({ category: str(c?.category), wrappedKey: str(c?.wrappedKey) })),
  folders: rows(body.folders).map((f) => ({ folder: str(f?.folder), wrappedKey: str(f?.wrappedKey) })),
  epoch: body.epoch,
  codeKind: body.codeKind,
});

const openerOf = (request: FastifyRequest, body: Record<string, unknown>): KernelOpener => ({
  accountSessionId: (request as unknown as UnifiedAuthRequest).authContext?.sessionId ?? null,
  firstSinceLaunch: body.firstSinceLaunch === true,
});

function codeInput(body: Record<string, unknown>): KernelCodeInput {
  const target = body.target ?? 'VAULT';
  if (!isKernelTarget(target)) throw new KernelServiceError('INVALID_INPUT', { reason: 'target' });
  return {
    target,
    mode: body.mode === 'OWN_CODE' ? 'OWN_CODE' : 'INHERITED',
    registrationRecord: typeof body.registrationRecord === 'string' ? body.registrationRecord : null,
    wrappedKey: str(body.wrappedKey),
    recoveryKey: body.recoveryKey,
    codeKind: body.codeKind,
  };
}

export default async function kernelMeRoutes(fastify: FastifyInstance, options: KernelRoutesOptions = {}) {
  const { store, effects, service: vaults } = kernelRuntime(fastify, options);
  const destroyAttempts = createKernelDestroyAttempts(fastify.redis ?? undefined);
  const folderTries = createKernelFolderThrottle(fastify.redis ?? undefined);

  acceptKernelParts(fastify);
  const handle = kernelHandler(vaults);
  const auth = { preValidation: [fastify.authenticate] };

  fastify.get('/kernel', auth, handle(async ({ userId, deposits, service, reply }) => sendSuccess(reply, await service.status(userId, deposits))));

  fastify.post('/kernel/setup/start', auth, handle(async ({ userId, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    return sendSuccess(reply, await service.startSetup(userId, str(body.registrationRequest)));
  }));

  // L'ouverture d'essai (#26067) : le client rejoue une ouverture sur ce qu'il propose, avant que rien ne soit posé.
  fastify.post('/kernel/setup/trial', auth, handle(async ({ userId, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    return sendSuccess(reply, await service.trySetup(userId, setupInput(body), str(body.startLoginRequest)));
  }));

  fastify.post('/kernel/setup/finish', auth, handle(async ({ userId, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    return sendSuccess(reply, await service.finishSetup(userId, { ...setupInput(body), origin: kernelOrigin(body.origin), proof: readCodeProof(body.proof), opener: openerOf(request, body), context: await kernelAttemptContextFrom(request) }));
  }));

  fastify.post('/kernel/unlock/start', auth, handle(async ({ userId, session, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const target = body.target ?? 'VAULT';
    if (!isKernelTarget(target)) throw new KernelServiceError('INVALID_INPUT', { reason: 'target' });
    return sendSuccess(reply, await folderTries.around(userId, target, () => service.startUnlock(userId, target, str(body.startLoginRequest), session)));
  }));

  fastify.post('/kernel/unlock/finish', auth, handle(async ({ userId, session, deposits, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const context = { ...(await kernelAttemptContextFrom(request)), position: readAlertPosition(body.position) };
    const result = await service.finishUnlock(userId, str(body.loginId), str(body.finishLoginRequest), context, session, openerOf(request, body), body.recover);
    if ('grant' in result) {
      const { target, deposit } = result.grant;
      await folderTries.giveBack(userId, target);
      if (!deposits && target === 'VAULT') void announceWaitingDeposits(fastify, { userId, ...deposit });
      return sendSuccess(reply, result.grant);
    }
    const { failure } = result;
    return sendError(reply, failure.destroyed ? 410 : 400, 'WRONG_CODE', {
      code: failure.destroyed ? 'KERNEL_VAULT_DESTROYED' : 'KERNEL_WRONG_CODE',
      details: { ...failure },
    });
  }));

  fastify.post('/kernel/unlock/abort', auth, handle(async ({ userId, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const context = { ...(await kernelAttemptContextFrom(request)), position: readAlertPosition(body.position) };
    const failure = await service.abortUnlock(userId, str(body.loginId), context);
    return sendError(reply, failure.destroyed ? 410 : 400, 'WRONG_CODE', {
      code: failure.destroyed ? 'KERNEL_VAULT_DESTROYED' : 'KERNEL_WRONG_CODE',
      details: { ...failure },
    });
  }));

  fastify.post('/kernel/lock', auth, handle(async ({ userId, session, service, reply }) => {
    await service.lock(userId, session);
    return sendSuccess(reply, { locked: true });
  }));

  fastify.post('/kernel/code/start', { ...auth, config: { rateLimit: codeChangeRateLimit() } }, handle(async ({ userId, session, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const target = body.target ?? 'VAULT';
    if (!isKernelTarget(target)) throw new KernelServiceError('INVALID_INPUT', { reason: 'target' });
    return sendSuccess(reply, await service.startCodeChange(userId, session, target, str(body.registrationRequest)));
  }));

  fastify.post('/kernel/code/trial', { ...auth, config: { rateLimit: codeChangeRateLimit() } }, handle(async ({ userId, session, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    return sendSuccess(reply, await service.tryCodeChange(userId, session, codeInput(body), str(body.startLoginRequest)));
  }));

  fastify.post('/kernel/code/finish', auth, handle(async ({ userId, session, deposits, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    await service.finishCodeChange(userId, session, { ...codeInput(body), origin: kernelOrigin(body.origin), proof: readCodeProof(body.proof), context: await kernelAttemptContextFrom(request) });
    return sendSuccess(reply, await service.status(userId, deposits));
  }));

  // La position GPS dans les courriels d'alerte (#22777) : coffre ouvert, jamais activée d'elle-même.
  fastify.put('/kernel/alert-position', auth, handle(async ({ userId, session, deposits, service, request, reply }) => {
    const { enabled } = (request.body ?? {}) as Record<string, unknown>;
    if (typeof enabled !== 'boolean') throw new KernelServiceError('INVALID_INPUT', { reason: 'enabled' });
    await service.allowAlertPosition(userId, session, enabled);
    return sendSuccess(reply, await service.status(userId, deposits));
  }));

  // ── Éléments ───────────────────────────────────────────────────────────────

  fastify.post('/kernel/folders', auth, handle(async ({ userId, session, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    return sendSuccess(reply, await service.createFolder(userId, session, { folder: str(body.folder), wrappedKey: str(body.wrappedKey) }));
  }));

  // La copie de la clé d'un dossier, sous la clé maîtresse seule : le code oublié se remplacera avec celui du Kernel (#26902).
  fastify.post('/kernel/folders/recovery', auth, handle(async ({ userId, session, service, request, reply }) => {
    const { folder, wrappedKey, recoveryKey } = (request.body ?? {}) as Record<string, unknown>;
    return sendSuccess(reply, await service.keepRecoveryKey(userId, session, { folder, wrappedKey, recoveryKey }));
  }));

  fastify.post('/kernel/items/move', auth, handle(async ({ userId, session, service, request, reply }) =>
    sendSuccess(reply, await service.moveItems(userId, session, (request.body ?? {}) as Record<string, unknown>))));

  fastify.post('/kernel/items', auth, handle(async ({ userId, session, deposits, service, request, reply }) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const item = await service.createItem(userId, session, {
      clientItemId: str(body.clientItemId),
      category: str(body.category),
      encryptedManifest: str(body.encryptedManifest),
      wrappedDek: str(body.wrappedDek),
      cipherSize: Number(body.cipherSize),
      partCount: Number(body.partCount),
    });
    // « Gardé » se dit `COMMITTED` à un client qui ne connaît pas les dépôts ; la ligne, elle, reste `DEPOSITED`.
    const state = item.state === 'DEPOSITED' && !deposits ? 'COMMITTED' : item.state;
    return sendSuccess(reply, { id: item.id, state, partCount: item.partCount, wrappedDek: item.state === 'DEPOSITED' ? '' : item.wrappedDek });
  }));

  fastify.put('/kernel/items/:id/parts/:n', auth, handle(async ({ userId, session, service, request, reply }) => {
    const { id, n } = request.params as { id: string; n: string };
    const index = Number(n);
    const item = await service.itemForWrite(userId, session, id);
    if (!Number.isInteger(index) || index < 0 || index >= item.partCount) throw new KernelServiceError('INVALID_INPUT', { reason: 'part' });
    const body = request.body;
    if (!Buffer.isBuffer(body) || body.length === 0) throw new KernelServiceError('INVALID_INPUT', { reason: 'body' });
    // Le quota a compté la taille annoncée : une part ne peut pas en porter davantage (#21490).
    if (body.length > item.cipherSize) throw new KernelServiceError('INVALID_INPUT', { reason: 'part-size' });
    await store.write(`${item.storageKey}/${index}`, { body, size: body.length, contentType: 'application/octet-stream' });
    return sendSuccess(reply, { part: index });
  }));

  fastify.post('/kernel/items/:id/commit', auth, handle(async ({ userId, session, service, request, reply }) => {
    const { id } = request.params as { id: string };
    const item = await service.commitItem(userId, session, id, partsArePresent(store));
    return sendSuccess(reply, { id: item.id, state: item.state });
  }));

  fastify.get('/kernel/items', auth, handle(async ({ userId, session, deposits, service, request, reply }) => {
    const q = (request.query ?? {}) as Record<string, unknown>;
    if (!isKernelFolder(q.category)) throw new KernelServiceError('INVALID_INPUT', { reason: 'category' });
    // SSOT de la pagination (#21564) : une seule source décode une borne de page.
    const { limit } = validatePagination(undefined, typeof q.limit === 'string' ? q.limit : undefined, { defaultLimit: 50, maxLimit: 100 });
    const cursor = typeof q.cursor === 'string' && /^[a-f0-9]{24}$/.test(q.cursor) ? q.cursor : null;
    const page = await service.listItems(userId, session, q.category, cursor, limit, deposits);
    return sendSuccess(reply, page.items, { pagination: { limit, hasMore: page.hasMore, nextCursor: page.nextCursor } });
  }));

  fastify.get('/kernel/items/:id', auth, handle(async ({ userId, session, deposits, service, request, reply }) => {
    const { id } = request.params as { id: string };
    return sendSuccess(reply, await service.keptItem(userId, session, id, deposits));
  }));

  fastify.get('/kernel/items/:id/parts/:n', auth, handle(async ({ userId, session, deposits, service, request, reply }) => {
    const { id, n } = request.params as { id: string; n: string };
    const item = await service.itemOf(userId, session, id);
    const index = Number(n);
    if (!readableStates(deposits).includes(item.state) || !Number.isInteger(index) || index < 0 || index >= item.partCount) {
      throw new KernelServiceError('INVALID_INPUT', { reason: 'part' });
    }
    const stream = await store.read(`${item.storageKey}/${index}`);
    if (!stream) return sendError(reply, 404, 'Part not found', { code: 'KERNEL_PART_NOT_FOUND' });
    reply.header('Content-Type', 'application/octet-stream');
    return reply.send(stream);
  }));

  fastify.delete('/kernel/items/:id', auth, handle(async ({ userId, session, service, request, reply }) => {
    const { id } = request.params as { id: string };
    await service.deleteItem(userId, session, id);
    return sendSuccess(reply, { deleted: true });
  }));

  // ── Journal (N13) et destruction (N14, W1) ─────────────────────────────────

  // `?all=1` : le client nomme chaque événement (#21623) ; `?interrupted=1` : les ouvertures interrompues seules en plus (#26124).
  fastify.get('/kernel/attempts', auth, handle(async ({ userId, session, service, request, reply }) => {
    await service.requireSession(userId, session);
    const { all, interrupted } = request.query as Record<string, unknown>;
    const rows = await fastify.prisma.securityEvent.findMany({
      where: { userId, eventType: { in: [...kernelJournalTypes({ everything: all === '1', interrupted: interrupted === '1' })] } },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { eventType: true, status: true, createdAt: true, userAgent: true, geoLocation: true, ipAddress: true, metadata: true },
    });
    return sendSuccess(reply, rows.map(forVaultJournal).map((r) => ({
      kind: r.eventType,
      success: r.status === 'SUCCESS',
      at: r.createdAt.toISOString(),
      device: journalDevice(r),
      location: r.geoLocation,
      ip: partialIp(r.ipAddress),
    })));
  }));

  /** Rend `true` quand le mot de passe du compte a été refusé — la réponse est alors partie, rien n'est effacé. */
  const destroyRefused = async (userId: string, request: FastifyRequest, reply: FastifyReply): Promise<boolean> => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const account = await fastify.prisma.user.findUnique({ where: { id: userId }, select: { password: true } });
    const refusal = await kernelDestroyRefusal(destroyAttempts, { userId, account, password: str(body.password) });
    if (!refusal) return false;
    const { status, code, error, retryAfter } = refusal;
    if (refusal.attemptsExhausted) {
      await effects.recordSecurityEvent({
        userId, eventType: 'KERNEL_DESTROY_PASSWORD_BLOCKED', severity: 'HIGH', status: 'BLOCKED',
        description: `My Kernel: ${KERNEL_DESTROY_MAX_PASSWORD_ATTEMPTS} wrong account passwords while erasing`,
        metadata: { attempts: KERNEL_DESTROY_MAX_PASSWORD_ATTEMPTS }, context: await kernelAttemptContextFrom(request),
      });
    }
    if (retryAfter !== undefined) reply.header('Retry-After', String(retryAfter));
    sendError(reply, status, error, { code, ...(retryAfter === undefined ? {} : { details: { retryAfter } }) });
    return true;
  };

  /** Destruction volontaire (N14) : le mot « SUPPRIMER » côté client, le mot de passe du compte ici. */
  fastify.post('/kernel/destroy', auth, handle(async ({ userId, service, request, reply }) => {
    // Lue avant toute attente : cette demande vise le Kernel d'aujourd'hui, pas celui qu'on recréerait pendant qu'elle traîne.
    const epoch = await service.currentEpoch(userId);
    if (await destroyRefused(userId, request, reply)) return reply;
    await service.destroy(userId, 'USER_REQUEST', await kernelAttemptContextFrom(request), { epoch });
    return sendSuccess(reply, { destroyed: true });
  }));

  /**
   * Page W1 : session du compte, mot de passe, PUIS jeton du courriel. L'état du
   * lien ne se dit qu'à qui connaît le mot de passe, et un refus ne le consomme pas.
   */
  fastify.post('/kernel/destroy/confirm', auth, handle(async ({ userId, service, request, reply }) => {
    if (await destroyRefused(userId, request, reply)) return reply;
    const body = (request.body ?? {}) as Record<string, unknown>;
    await service.destroyWithEmailToken(userId, str(body.token), await kernelAttemptContextFrom(request));
    return sendSuccess(reply, { destroyed: true });
  }));
}
