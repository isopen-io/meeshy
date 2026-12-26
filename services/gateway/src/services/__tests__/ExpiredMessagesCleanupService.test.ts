import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../utils/logger-enhanced', () => {
  const actual = jest.requireActual('../../utils/logger-enhanced') as {
    enhancedLogger: Record<string, unknown>;
  };
  const child: Record<string, unknown> = {};
  Object.assign(child, {
    trace: jest.fn(),
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    fatal: jest.fn(),
    child: () => child,
  });
  return {
    ...actual,
    enhancedLogger: { ...actual.enhancedLogger, child: () => child },
  };
});

import { enhancedLogger } from '../../utils/logger-enhanced';
import { ExpiredMessagesCleanupService } from '../ExpiredMessagesCleanupService';
import { memoryMarks } from '../../__tests__/helpers/memory-marks';
import { sharedTranslationRow, sharedTranslationTable } from '../../__tests__/helpers/shared-translation-table';
import type { PeriodMarkStore } from '../../utils/run-once-per-period';

const sharedLog = enhancedLogger.child({ module: 'test-probe' }) as unknown as {
  error: jest.Mock;
  warn: jest.Mock;
  info: jest.Mock;
};

const burnRefusedCalls = () =>
  sharedLog.error.mock.calls.filter((call) => String(call[0]).includes('burn refused'));

/**
 * Un message qui s'autodétruit ne s'autodétruisait que sur l'écran.
 *
 * `Message.expiresAt` est écrit par les deux transports d'envoi, les trois
 * clients replient la bulle quand l'échéance passe — et le serveur, lui, ne
 * balayait RIEN. Aucune lecture ne filtre `expiresAt` (les ~119 lectures du
 * modèle sont gardées par le seul `deletedAt`), aucun service ne détruisait la
 * ligne : le texte en clair restait servi par `GET /conversations/:id/messages`
 * indéfiniment après l'échéance. Une réinstallation, un nouvel appareil, le web
 * (qui n'a AUCUN traitement d'éphémère) ou un simple appel d'API avec un jeton
 * valide le rendaient intégralement.
 *
 * Ces tests décrivent le balayage qui manquait, et surtout les deux endroits où
 * il peut faire pire que le défaut qu'il ferme : apparier un message NON
 * éphémère, et apparier un message que son créateur n'a pas marqué vivant.
 */

const NOW = new Date('2026-08-12T12:00:00.000Z');
const LAPSED = new Date('2026-08-12T11:59:00.000Z');

interface MessageRow {
  id: string;
  conversationId: string;
  senderId: string;
  sender: { id: string; userId: string | null } | null;
  content: string;
  metadata: unknown;
  messageType: string;
  expiresAt: Date | null;
  attachments: Array<{ id: string; mimeType: string | null }>;
  isViewOnce?: boolean;
  ephemeralDuration?: number | null;
  effectFlags?: number | null;
}

function messageRow(overrides: Partial<MessageRow> = {}): MessageRow {
  return {
    id: 'msg-1',
    conversationId: 'conv-1',
    senderId: 'participant-1',
    sender: { id: 'participant-1', userId: 'user-1' },
    content: 'le secret',
    metadata: null,
    messageType: 'text',
    expiresAt: LAPSED,
    attachments: [],
    ...overrides,
  };
}

/** Une ligne échue telle que la lecture brute la rend : son seul identifiant. */
const dueId = ({ id }: MessageRow) => ({ _id: { $oid: id } });

function buildPrisma(rows: MessageRow[]) {
  const message = {
    findRaw: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue(rows.map(dueId)),
    findMany: jest.fn<(args: unknown) => Promise<MessageRow[]>>().mockResolvedValue(rows),
    findFirst: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue(null),
    update: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue({}),
  };
  // #11269 (F5) — la purge d'une vue unique pose son estampille par une
  // écriture CONDITIONNÉE ; le double la fait passer par `update`, où les
  // témoins lisent déjà les écritures et en simulent les échecs.
  const messageWithStamp = {
    ...message,
    updateMany: jest.fn<(args: unknown) => Promise<{ count: number }>>().mockImplementation(async (args) => {
      await message.update(args);
      return { count: 1 };
    }),
  };
  return {
    userMessageDeletion: { findMany: jest.fn<(args: unknown) => Promise<unknown[]>>().mockResolvedValue([]) },
    message: messageWithStamp,
    conversation: {
      findUnique: jest.fn<(args: unknown) => Promise<unknown>>()
        .mockResolvedValue({ lastMessageAt: NOW, createdAt: NOW }),
      updateMany: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue({ count: 1 }),
    },
    notification: {
      findMany: jest.fn<(args: unknown) => Promise<unknown[]>>().mockResolvedValue([]),
      deleteMany: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue({ count: 0 }),
    },
    trackingLink: {
      updateMany: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue({ count: 0 }),
      findMany: jest.fn<(args: unknown) => Promise<unknown[]>>().mockResolvedValue([]),
    },
    conversationMessageStats: {
      findUnique: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue(null),
      update: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue({}),
    },
    $runCommandRaw: jest.fn<(command: unknown) => Promise<unknown>>()
      .mockResolvedValue({ cursor: { firstBatch: [] } }),
  } as unknown as import('@meeshy/shared/prisma/client').PrismaClient;
}

function buildAttachments() {
  return {
    deleteAttachment: jest.fn<(id: string) => Promise<void>>().mockResolvedValue(undefined),
  };
}

function buildManager() {
  const emit = jest.fn<(event: string, payload: unknown) => void>();
  const to = jest.fn<(room: string) => { emit: typeof emit }>().mockReturnValue({ emit });
  return {
    emit,
    to,
    getIO: jest.fn<() => { to: typeof to }>().mockReturnValue({ to }),
    enqueueOfflineMessageMutation: jest.fn<(params: unknown) => Promise<void>>()
      .mockResolvedValue(undefined),
    emitUnreadCountsToRecipients: jest.fn<(params: unknown) => Promise<void>>()
      .mockResolvedValue(undefined),
  };
}

const buildService = (
  rows: MessageRow[],
  options: {
    attachments?: { deleteAttachment: (id: string) => Promise<void> };
    manager?: ReturnType<typeof buildManager> | null;
    marks?: PeriodMarkStore;
  } = {},
) => {
  const prisma = buildPrisma(rows);
  const attachments = options.attachments ?? buildAttachments();
  const manager = options.manager === undefined ? buildManager() : options.manager;
  const service = new ExpiredMessagesCleanupService(prisma, {
    attachmentRemover: attachments,
    now: () => NOW,
    resolveManager: () => manager,
    marks: options.marks ?? memoryMarks(),
  });
  return { service, prisma, attachments, manager };
};

type DueArgs = { filter: Record<string, unknown>; options: { sort: unknown; limit: number } };
const dueArgs = (prisma: unknown) =>
  ((prisma as { message: { findRaw: jest.Mock } }).message.findRaw.mock.calls[0][0]) as DueArgs;

const findManyArgs = (prisma: unknown) =>
  ((prisma as { message: { findMany: jest.Mock } }).message.findMany.mock.calls[0][0]) as {
    where: Record<string, unknown>;
  };

const updateCalls = (prisma: unknown) =>
  (prisma as { message: { update: jest.Mock } }).message.update.mock.calls as Array<[
    { where: { id: string }; data: Record<string, unknown> },
  ]>;

describe('ExpiredMessagesCleanupService', () => {
  it('ne balaye que les messages dont l’échéance est passée', async () => {
    const { service, prisma } = buildService([messageRow()]);

    await service.cleanup();

    expect(dueArgs(prisma).filter.expiresAt).toMatchObject({ $lt: { $date: NOW.toISOString() } });
  });

  it('apparie le vivant sur l’ABSENCE de `deletedAt` autant que sur sa nullité', async () => {
    const { service, prisma } = buildService([messageRow()]);

    await service.cleanup();

    // `deletedAt: null` seul manquerait toute ligne dont le créateur n'a pas
    // écrit `LIVE_MESSAGE_MARK` — elle ne serait JAMAIS balayée. En lecture
    // brute, `null` apparie les deux états ; chez Prisma, il faut les nommer.
    expect(dueArgs(prisma).filter).toHaveProperty('deletedAt', null);
    expect(findManyArgs(prisma).where).toMatchObject({
      OR: [{ deletedAt: null }, { deletedAt: { isSet: false } }],
    });
  });

  it('borne la fournée et draine les plus anciennes échéances d’abord', async () => {
    const { service, prisma } = buildService([messageRow()]);

    await service.cleanup();

    const { options } = dueArgs(prisma);
    expect(options.limit).toBeGreaterThan(0);
    expect(options.sort).toEqual({ expiresAt: 1 });
  });

  it('efface le clair, le chiffré, les traductions et le payload structuré, et pose `deletedAt`', async () => {
    const { service, prisma } = buildService([messageRow()]);

    await service.cleanup();

    expect(updateCalls(prisma)[0][0]).toEqual({
      where: { id: 'msg-1' },
      data: {
        content: '',
        encryptedContent: null,
        encryptionMetadata: null,
        translations: null,
        metadata: null,
        deletedAt: NOW,
      },
    });
  });

  it('efface `encryptionMetadata` — l’enveloppe d’un chiffré ne survit pas à sa destruction (#18556)', async () => {
    const { service, prisma } = buildService([messageRow()]);

    await service.cleanup();

    expect(updateCalls(prisma)[0][0].data).toHaveProperty('encryptionMetadata', null);
  });

  it('efface `metadata` — les coordonnées d’un lieu partagé y sont EN CLAIR', async () => {
    // `metadata` n'est pas de la décoration : `MessageProcessor.saveMessage` y
    // range le lieu partagé (`metadata.location`, stockage en clair assumé) et
    // l'instantané figé du post cité (`metadata.postReplyTo` — contenu,
    // vignette, compteurs). Le laisser intact laissait la position GPS d'un
    // partage éphémère survivre à son échéance, en clair et pour toujours,
    // alors que le texte du même message était détruit. La destruction a été
    // ÉCRITE pour fermer la fuite au repos ; elle la laissait ouverte sur le
    // seul champ où la donnée est la plus sensible.
    const { service, prisma } = buildService([
      messageRow({ metadata: { location: { latitude: 48.8566, longitude: 2.3522 } } }),
    ]);

    await service.cleanup();

    expect(updateCalls(prisma)[0][0].data.metadata).toBeNull();
  });

  it('capture `metadata` AVANT de l’effacer — les effets de retrait le lisent', async () => {
    // L'ordre est un invariant, pas une commodité : `applyMessageRemovalEffects`
    // lit `metadata` pour décompter les compteurs de conversation, et
    // l'effacement le rend illisible. La copie est prise dans le `select` de la
    // requête, jamais relue après l'écriture.
    const { service, prisma } = buildService([messageRow()]);

    await service.cleanup();

    const select = (prisma as unknown as { message: { findMany: jest.Mock } })
      .message.findMany.mock.calls[0][0] as { select: Record<string, unknown> };
    expect(select.select.metadata).toBe(true);
  });

  it('ne détruit RIEN d’un message que la requête rendrait sans échéance', async () => {
    // Filet de sécurité de dernier ressort : sur MongoDB, l'ordre BSON place
    // `null` avant les dates. `$lt` est bracketé par type et n'apparie donc pas
    // les nuls — mais le rayon de souffle d'une erreur ici est la destruction
    // de TOUS les messages de la base, et un invariant à ce prix se vérifie
    // dans le processus plutôt que dans les notes.
    const { service, prisma, attachments } = buildService([
      messageRow({ id: 'jamais-ephemere', expiresAt: null }),
      messageRow({ id: 'pas-encore-echu', expiresAt: new Date(NOW.getTime() + 60_000) }),
    ]);

    const burned = await service.cleanup();

    expect(updateCalls(prisma)).toHaveLength(0);
    expect(attachments.deleteAttachment).not.toHaveBeenCalled();
    expect(burned).toEqual({ burned: 0 });
  });

  it('supprime les pièces jointes AVANT d’effacer la ligne qui les nomme', async () => {
    const { service, prisma, attachments } = buildService([
      messageRow({ attachments: [{ id: 'att-1', mimeType: 'image/jpeg' }] }),
    ]);

    await service.cleanup();

    expect(attachments.deleteAttachment).toHaveBeenCalledWith('att-1');
    const removalOrder = (attachments.deleteAttachment as jest.Mock).mock.invocationCallOrder[0];
    const eraseOrder = (prisma as unknown as { message: { update: jest.Mock } })
      .message.update.mock.invocationCallOrder[0];
    expect(removalOrder).toBeLessThan(eraseOrder);
  });

  it('un fichier récalcitrant n’empêche pas la destruction du contenu', async () => {
    const attachments = {
      deleteAttachment: jest.fn<(id: string) => Promise<void>>()
        .mockRejectedValue(new Error('disk gone')),
    };
    const { service, prisma } = buildService(
      [messageRow({ attachments: [{ id: 'att-1', mimeType: 'image/jpeg' }] })],
      { attachments },
    );

    const result = await service.cleanup();

    expect(updateCalls(prisma)).toHaveLength(1);
    expect(result).toEqual({ burned: 1 });
  });

  it('joue les effets de retrait partagés, avec le contenu CAPTURÉ avant l’effacement', async () => {
    const { service, prisma } = buildService([messageRow()]);

    await service.cleanup();

    // `applyMessageRemovalEffects` est l'unité des quatre écrivains de
    // `deletedAt` ; ce balayage est le cinquième. Le recalcul de
    // `lastMessageAt` en est l'effet observable le plus direct.
    expect((prisma as unknown as { conversation: { updateMany: jest.Mock } })
      .conversation.updateMany).toHaveBeenCalled();
  });

  it('un message dont l’effacement échoue ne fait pas échouer la passe', async () => {
    const { service, prisma } = buildService([
      messageRow({ id: 'msg-1' }),
      messageRow({ id: 'msg-2' }),
    ]);
    (prisma as unknown as { message: { update: jest.Mock } }).message.update
      .mockRejectedValueOnce(new Error('write conflict'));

    const result = await service.cleanup();

    expect(result).toEqual({ burned: 1 });
    expect(updateCalls(prisma)).toHaveLength(2);
  });

  it('une requête en échec rend une passe vide au lieu de propager', async () => {
    const { service, prisma } = buildService([messageRow()]);
    (prisma as unknown as { message: { findMany: jest.Mock } }).message.findMany
      .mockRejectedValueOnce(new Error('mongo down'));

    await expect(service.cleanup()).resolves.toEqual({ burned: 0 });
  });

  it('annonce la destruction à la room, à la liste et à la file hors ligne, sous son propre nom', async () => {
    // `message:expired`, pas `message:deleted` : même effet visuel pour un
    // client (retirer la bulle), mais la CAUSE diffère — personne n'a demandé
    // ce retrait, le minuteur posé à l'envoi l'a décidé. Un client qui veut
    // distinguer les deux (toast, log) doit pouvoir le faire sur le NOM.
    const { service, manager } = buildService([messageRow()]);

    await service.cleanup();

    expect(manager!.to).toHaveBeenCalledWith('conversation:conv-1');
    expect(manager!.emit).toHaveBeenCalledWith('message:expired', {
      messageId: 'msg-1',
      conversationId: 'conv-1',
    });
    expect(manager!.enqueueOfflineMessageMutation).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'expired', messageId: 'msg-1' }),
    );
  });

  it('repousse la pastille de non-lus en excluant l’auteur du message', async () => {
    const { service, manager } = buildService([messageRow()]);

    await service.cleanup();

    expect(manager!.emitUnreadCountsToRecipients).toHaveBeenCalledWith({
      conversationId: 'conv-1',
      about: 'msg-1',
      senderId: 'participant-1',
    });
  });

  it('n’annonce qu’APRÈS avoir effacé — un client qui recharge ne doit rien retrouver', async () => {
    const { service, prisma, manager } = buildService([messageRow()]);

    await service.cleanup();

    const eraseOrder = (prisma as unknown as { message: { update: jest.Mock } })
      .message.update.mock.invocationCallOrder[0];
    expect(manager!.emit.mock.invocationCallOrder[0]).toBeGreaterThan(eraseOrder);
  });

  it('détruit quand même quand le socket n’est pas encore câblé', async () => {
    const { service, prisma } = buildService([messageRow()], { manager: null });

    const result = await service.cleanup();

    expect(updateCalls(prisma)).toHaveLength(1);
    expect(result).toEqual({ burned: 1 });
  });

  it('n’annonce pas un message que l’effacement a refusé', async () => {
    const { service, prisma, manager } = buildService([messageRow()]);
    (prisma as unknown as { message: { update: jest.Mock } }).message.update
      .mockRejectedValueOnce(new Error('write conflict'));

    await service.cleanup();

    expect(manager!.emit).not.toHaveBeenCalled();
  });

  it('le prédicat exige une échéance PRÉSENTE, NON NULLE et passée — jamais l’ordre BSON', async () => {
    // Incident prod : le connecteur Prisma/Mongo passe par un pipeline
    // d'agrégation où `$lt` suit l'ordre BSON total — `null`/absent passent
    // AVANT les dates et la page de 500 se remplit de lignes sans échéance,
    // que le filet refuse à chaque passe. Le prédicat doit exclure ces états
    // EXPLICITEMENT, pas par hypothèse de bracketing.
    const { service, prisma } = buildService([messageRow()]);

    await service.cleanup();

    expect(dueArgs(prisma).filter).toEqual({
      expiresAt: { $type: 'date', $lt: { $date: NOW.toISOString() } },
      deletedAt: null,
    });
    expect(findManyArgs(prisma).where.OR).toEqual([{ deletedAt: null }, { deletedAt: { isSet: false } }]);
  });

  it('le refus de brûler emporte un échantillon exploitable des lignes refusées', async () => {
    sharedLog.error.mockClear();
    const { service } = buildService([
      messageRow({ id: 'sans-echeance-1', expiresAt: null }),
      messageRow({ id: 'sans-echeance-2', expiresAt: null }),
      messageRow({ id: 'pas-echu', expiresAt: new Date(NOW.getTime() + 60_000) }),
      messageRow({ id: 'sans-echeance-4', expiresAt: null }),
    ]);

    await service.cleanup();

    const calls = burnRefusedCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toMatchObject({
      returned: 4,
      lapsed: 0,
      refusedSample: [
        { id: 'sans-echeance-1', expiresAtType: 'null', expiresAtValue: 'null' },
        { id: 'sans-echeance-2', expiresAtType: 'null', expiresAtValue: 'null' },
        {
          id: 'pas-echu',
          expiresAtType: 'Date',
          expiresAtValue: JSON.stringify(new Date(NOW.getTime() + 60_000)),
        },
      ],
    });
  });

  it('le refus persistant ne part en ERROR qu’à la première passe puis une fois toutes les 10', async () => {
    sharedLog.error.mockClear();
    const { service } = buildService([messageRow({ id: 'refuse', expiresAt: null })]);

    for (let pass = 0; pass < 10; pass += 1) {
      await service.cleanup();
    }
    expect(burnRefusedCalls()).toHaveLength(1);

    await service.cleanup();
    const calls = burnRefusedCalls();
    expect(calls).toHaveLength(2);
    expect(calls[1][1]).toMatchObject({ suppressedOccurrences: 9 });
  });

  it('une passe saine remet le dédoublonnage à zéro — le refus suivant repart en ERROR immédiat', async () => {
    sharedLog.error.mockClear();
    const { service, prisma } = buildService([]);
    const { findMany, findRaw } = (prisma as unknown as { message: { findMany: jest.Mock; findRaw: jest.Mock } }).message;
    const refused = [messageRow({ id: 'refuse', expiresAt: null })];
    findRaw.mockResolvedValue(refused.map(dueId) as never);
    findMany
      .mockResolvedValueOnce(refused)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(refused);

    await service.cleanup();
    await service.cleanup();
    await service.cleanup();

    const calls = burnRefusedCalls();
    expect(calls).toHaveLength(2);
    expect(calls[1][1]).toMatchObject({ suppressedOccurrences: 0 });
  });

  it("ne DÉTRUIT pas une vue unique non éphémère que l'ancien chemin avait programmée (#7578)", async () => {
    // L'ancien `scheduleViewOnceBurn` posait `expiresAt` dès la PREMIÈRE
    // ouverture, auteur compris. La détruire ici supprimerait la bulle pour
    // tous et le message chez qui ne l'a jamais vu.
    const { service, prisma, manager } = buildService([
      messageRow({ isViewOnce: true, ephemeralDuration: null }),
    ]);

    const result = await service.cleanup();

    expect(result).toEqual({ burned: 0 });
    expect(updateCalls(prisma).some(([args]) => 'deletedAt' in args.data)).toBe(false);
    expect(manager?.emit).not.toHaveBeenCalled();
  });

  // #8345 — flamme-œil ET vue unique : la flamme gouverne la BULLE
  // (`expiresAt`), la vue unique le seul CONTENU (`viewOnceBurnAt`). Classer la
  // ligne en « vue unique héritée » annulerait la destruction promise par la
  // flamme (`expiresAt: null`) et purgerait le contenu sur-le-champ.
  it.each([
    ['EPHEMERAL | EPHEMERAL_AFTER_READ', MESSAGE_EFFECT_FLAGS.EPHEMERAL | MESSAGE_EFFECT_FLAGS.EPHEMERAL_AFTER_READ],
    ['EPHEMERAL_AFTER_READ seul', MESSAGE_EFFECT_FLAGS.EPHEMERAL_AFTER_READ],
  ])('une flamme-œil à vue unique échue (%s) est DÉTRUITE, jamais réévaluée en vue unique héritée (#8345)', async (_label, effectFlags) => {
    const { service, prisma } = buildService([
      messageRow({ isViewOnce: true, ephemeralDuration: null, effectFlags }),
    ]);

    const result = await service.cleanup();

    expect(result).toEqual({ burned: 1 });
    const calls = updateCalls(prisma);
    expect(calls.some(([args]) => 'deletedAt' in args.data)).toBe(true);
    expect(calls.some(([args]) => 'viewOnceBurnAt' in args.data)).toBe(false);
  });

  it('`start` balaye immédiatement puis à intervalle, `stop` désarme', async () => {
    jest.useFakeTimers();
    try {
      const { service, prisma } = buildService([messageRow()]);
      const { findMany, findRaw } = (prisma as unknown as { message: { findMany: jest.Mock; findRaw: jest.Mock } }).message;
      // Deux balayages par passe : l'éphémère (`expiresAt`) et la purge des vues
      // uniques (`viewOnceBurnAt`, #7578). Chacun se compte par sa question.
      const passes = (column: string) =>
        [...findRaw.mock.calls, ...findMany.mock.calls].filter((call) => JSON.stringify(call[0]).includes(column)).length;

      service.start(60_000);
      expect(passes('expiresAt')).toBe(1);
      expect(passes('viewOnceBurnAt')).toBe(1);

      jest.advanceTimersByTime(60_000);
      expect(passes('expiresAt')).toBe(2);
      expect(passes('viewOnceBurnAt')).toBe(2);

      service.stop();
      jest.advanceTimersByTime(180_000);
      expect(passes('expiresAt')).toBe(2);
      expect(passes('viewOnceBurnAt')).toBe(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('un redémarrage ne relit pas tous les messages système : le rattrapage des avis de capture ne passe qu’une fois (#26468)', async () => {
    const marks = memoryMarks();
    const restart = async () => {
      const { service, prisma } = buildService([], { marks });
      service.start(60_000);
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
      service.stop();
      const { findMany } = (prisma as unknown as { message: { findMany: jest.Mock } }).message;
      return findMany.mock.calls.filter(([args]) => JSON.stringify(args).includes('"messageSource":"system"')).length;
    };

    expect(await restart()).toBe(1);
    expect(await restart()).toBe(0);
  });
});

/**
 * L'échéance d'un éphémère DÉTRUIT le contenu (`content`, `encryptedContent`,
 * `translations`, `metadata`) — et laissait la version SCELLÉE que les appareils
 * des membres s'étaient passée (#9899, audit C4) : ce que l'expéditeur croyait
 * détruit restait lisible, pour qui détenait la clé, dans la table voisine.
 *
 * Le balayage appelle `applyMessageRemovalEffects` pour chaque message, et
 * l'effacement y vit : ces témoins gardent que l'appel reste le chemin, et que
 * la table se vide vraiment. Le double de la table APPLIQUE le `where`.
 */
describe('ExpiredMessagesCleanupService — traductions partagées', () => {
  const serviceWith = (rows: MessageRow[], table: ReturnType<typeof sharedTranslationTable>) => {
    const base = buildPrisma(rows);
    // Le double rend ses lignes à TOUTE lecture ; la cascade des réponses (#8630)
    // interroge `replyToId` et prendrait les autres lignes pour des réponses à
    // emporter. Personne ne cite ces messages : la base répondrait « aucune ».
    (base as unknown as { message: { findMany: jest.Mock } }).message.findMany.mockImplementation(
      async (args: unknown) => (JSON.stringify(args).includes('replyToId') ? [] : rows),
    );
    const prisma = {
      ...(base as object),
      sharedTranslation: table.delegate,
    } as unknown as import('@meeshy/shared/prisma/client').PrismaClient;
    const service = new ExpiredMessagesCleanupService(prisma, {
      attachmentRemover: buildAttachments(),
      now: () => NOW,
      resolveManager: () => null,
    });
    return { service, prisma };
  };

  it('efface les traductions partagées du message échu — toutes ses langues', async () => {
    const table = sharedTranslationTable([
      sharedTranslationRow({ id: 'fr', messageId: 'msg-1', targetLanguage: 'fr' }),
      sharedTranslationRow({ id: 'en', messageId: 'msg-1', targetLanguage: 'en' }),
    ]);
    const { service } = serviceWith([messageRow()], table);

    await service.cleanup();

    expect(table.remainingIds()).toEqual([]);
  });

  it("laisse intactes celles d'un message que la requête rendrait sans être échu", async () => {
    // Le filet `_isLapsed` refuse le message ; l'effacement ne doit pas le
    // rattraper par la porte de derrière.
    const table = sharedTranslationTable([
      sharedTranslationRow({ id: 'détruit', messageId: 'msg-1' }),
      sharedTranslationRow({ id: 'pas-échu', messageId: 'msg-pas-echu' }),
      sharedTranslationRow({ id: 'jamais-éphémère', messageId: 'msg-sans-echeance' }),
    ]);
    const { service } = serviceWith(
      [
        messageRow({ id: 'msg-1' }),
        messageRow({ id: 'msg-pas-echu', expiresAt: new Date(NOW.getTime() + 60_000) }),
        messageRow({ id: 'msg-sans-echeance', expiresAt: null }),
      ],
      table,
    );

    await service.cleanup();

    expect(table.remainingIds()).toEqual(['pas-échu', 'jamais-éphémère']);
  });

  it("garde celles d'un message dont l'effacement a échoué — la passe suivante reprend les deux", async () => {
    const table = sharedTranslationTable([sharedTranslationRow({ id: 'reste', messageId: 'msg-1' })]);
    const { service, prisma } = serviceWith([messageRow()], table);
    (prisma as unknown as { message: { update: jest.Mock } }).message.update.mockRejectedValueOnce(
      new Error('write conflict'),
    );

    await service.cleanup();

    expect(table.remainingIds()).toEqual(['reste']);
  });

  it("une table voisine qui ne répond pas ne fait ni échouer la passe ni sortir le message du décompte", async () => {
    const table = sharedTranslationTable([sharedTranslationRow({ messageId: 'msg-1' })]);
    table.deleteMany.mockRejectedValueOnce(new Error('mongo down'));
    const { service } = serviceWith([messageRow()], table);

    await expect(service.cleanup()).resolves.toEqual({ burned: 1 });
  });

  it("la purge d'une vue unique efface aussi les traductions partagées de la bulle purgée", async () => {
    // L'autre moitié du même service : `purgeViewOnce` n'appelle pas les effets
    // de retrait (la bulle reste, aucun `deletedAt`) et porte l'effacement
    // elle-même.
    const table = sharedTranslationTable([
      sharedTranslationRow({ id: 'purgée', messageId: 'msg-1' }),
      sharedTranslationRow({ id: 'voisine', messageId: 'msg-ailleurs' }),
    ]);
    const { service } = serviceWith([messageRow()], table);

    await service.purgeViewOnce();

    expect(table.remainingIds()).toEqual(['voisine']);
  });
});

describe('#11269 — le journal de purge des vues uniques', () => {
  it('journalise chaque ligne purgée : message, conversation, pièces, fichiers en attente', async () => {
    const prisma = {
      ...(buildPrisma([messageRow({ attachments: [{ id: 'att-1', mimeType: 'image/jpeg' }] })]) as object),
      messageAttachment: { count: jest.fn<(args: unknown) => Promise<number>>().mockResolvedValue(0) },
      sharedTranslation: sharedTranslationTable([]).delegate,
    } as unknown as import('@meeshy/shared/prisma/client').PrismaClient;
    const service = new ExpiredMessagesCleanupService(prisma, {
      attachmentRemover: buildAttachments(),
      now: () => NOW,
      resolveManager: () => null,
    });
    sharedLog.info.mockClear();

    await service.purgeViewOnce();

    const journal = sharedLog.info.mock.calls.find((call) => String(call[0]).includes('view-once purged'));
    expect(journal?.[1]).toMatchObject({
      messageId: 'msg-1',
      conversationId: 'conv-1',
      attachments: 1,
      filesPending: false,
      firstPurge: true,
    });
  });
});
