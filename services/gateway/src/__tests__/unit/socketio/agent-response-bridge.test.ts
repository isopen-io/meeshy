/**
 * Le pont entre une réponse de l'agent (ZMQ) et le pipeline de messagerie
 * (#6192) : résolution des mentions, participant émetteur, et l'image de
 * l'article joint au message qui lance un sujet. Extrait de
 * MeeshySocketIOManager pour être testable et pour ne pas ajouter à un
 * fichier hors budget.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { handleAgentResponse, type AgentResponseBridgeDeps, type AgentResponsePayload } from '../../../socketio/agent-response-bridge';

const CONV = '507f1f77bcf86cd799439011';
const USER = '507f1f77bcf86cd799439012';
const PARTICIPANT = '507f1f77bcf86cd799439013';
const ARTICLE = 'https://www.camerounweb.com/faits-divers/bonaberi';

function makeResponse(overrides: Partial<AgentResponsePayload> = {}): AgentResponsePayload {
  return {
    type: 'agent:response',
    conversationId: CONV,
    asUserId: USER,
    content: 'Vous avez vu ça à Bonabéri ? 😳',
    originalLanguage: 'fr',
    messageSource: 'agent',
    metadata: { agentType: 'orchestrator', roleConfidence: 1 },
    ...overrides,
  };
}

function makeDeps(overrides: Partial<AgentResponseBridgeDeps> = {}) {
  const saved = { id: 'msg-1', createdAt: new Date('2026-09-12T10:00:00Z'), content: 'x' };
  const deps = {
    prisma: {
      participant: {
        findFirst: jest.fn<any>().mockResolvedValue({ id: PARTICIPANT }),
        findMany: jest.fn<any>().mockResolvedValue([]),
      },
    },
    messagingService: { handleMessage: jest.fn<any>().mockResolvedValue({ success: true, data: saved }) },
    mentionService: {
      extractMentionsWithParticipants: jest.fn<any>().mockReturnValue([]),
      resolveUsernames: jest.fn<any>().mockResolvedValue(new Map()),
    },
    resolveUsernamesToIds: jest.fn<any>().mockResolvedValue([]),
    attachmentService: { uploadFile: jest.fn<any>().mockResolvedValue({ id: 'att-1' }) },
    resolveIllustration: jest.fn<any>().mockResolvedValue(null),
    officialAgentId: jest.fn<any>().mockResolvedValue(USER),
    broadcastNewMessage: jest.fn<any>().mockResolvedValue(undefined),
    ...overrides,
  };
  return deps as unknown as AgentResponseBridgeDeps & typeof deps;
}

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

beforeEach(() => {
  jest.clearAllMocks();
});

describe('handleAgentResponse — l’auteur est le compte officiel de l’agent, ou personne (#24282)', () => {
  const expectNothingPublished = (deps: ReturnType<typeof makeDeps>) => {
    expect(deps.prisma.participant.findFirst).not.toHaveBeenCalled();
    expect(deps.attachmentService.uploadFile).not.toHaveBeenCalled();
    expect(deps.messagingService.handleMessage).not.toHaveBeenCalled();
    expect(deps.broadcastNewMessage).not.toHaveBeenCalled();
  };

  it('refuse une réponse signée d’un vrai membre, même participant de la conversation', async () => {
    const deps = makeDeps({ officialAgentId: jest.fn<any>().mockResolvedValue('507f1f77bcf86cd7994390ff') } as Partial<AgentResponseBridgeDeps>);
    deps.resolveIllustration.mockResolvedValue({ buffer: JPEG, filename: 'a.jpg', mimeType: 'image/jpeg' });

    await expect(handleAgentResponse(deps, makeResponse({ illustration: { sourceUrl: ARTICLE } }))).resolves.toBeNull();

    expectNothingPublished(deps);
  });

  it('refuse tout tant que le compte officiel n’existe pas', async () => {
    const deps = makeDeps({ officialAgentId: jest.fn<any>().mockResolvedValue(null) } as Partial<AgentResponseBridgeDeps>);
    await expect(handleAgentResponse(deps, makeResponse())).resolves.toBeNull();
    expectNothingPublished(deps);
  });

  it('refuse tout quand le compte officiel est illisible', async () => {
    const deps = makeDeps({ officialAgentId: jest.fn<any>().mockRejectedValue(new Error('mongo')) } as Partial<AgentResponseBridgeDeps>);
    await expect(handleAgentResponse(deps, makeResponse())).resolves.toBeNull();
    expectNothingPublished(deps);
  });

  it('rend l’identifiant du message publié par le compte officiel', async () => {
    await expect(handleAgentResponse(makeDeps(), makeResponse())).resolves.toBe('msg-1');
  });
});

describe('handleAgentResponse — texte', () => {
  it('posts the message through the messaging pipeline as the sender participant and broadcasts it', async () => {
    const deps = makeDeps();
    await handleAgentResponse(deps, makeResponse({ replyToId: 'msg-0' }));

    expect(deps.prisma.participant.findFirst).toHaveBeenCalledWith({
      where: { userId: USER, conversationId: CONV, isActive: true },
      select: { id: true },
    });
    expect(deps.messagingService.handleMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: CONV,
        content: 'Vous avez vu ça à Bonabéri ? 😳',
        originalLanguage: 'fr',
        messageType: 'text',
        messageSource: 'agent',
        replyToId: 'msg-0',
        isAnonymous: false,
      }),
      PARTICIPANT,
    );
    expect(deps.messagingService.handleMessage.mock.calls[0][0]).not.toHaveProperty('attachmentIds');
    expect(deps.broadcastNewMessage).toHaveBeenCalledWith(expect.objectContaining({ id: 'msg-1' }), CONV);
  });

  it('does nothing when the borrowed user is not an active participant', async () => {
    const deps = makeDeps();
    deps.prisma.participant.findFirst.mockResolvedValue(null);
    await handleAgentResponse(deps, makeResponse());
    expect(deps.messagingService.handleMessage).not.toHaveBeenCalled();
    expect(deps.broadcastNewMessage).not.toHaveBeenCalled();
  });

  it('does not broadcast when the pipeline refuses the message', async () => {
    const deps = makeDeps();
    deps.messagingService.handleMessage.mockResolvedValue({ success: false, error: 'nope' });
    await handleAgentResponse(deps, makeResponse());
    expect(deps.broadcastNewMessage).not.toHaveBeenCalled();
  });

  it('resolves explicit mentioned usernames to user ids', async () => {
    const deps = makeDeps();
    deps.resolveUsernamesToIds.mockResolvedValue(['u-alice']);
    await handleAgentResponse(deps, makeResponse({ mentionedUsernames: ['alice'] }));
    expect(deps.resolveUsernamesToIds).toHaveBeenCalledWith(['alice']);
    expect(deps.messagingService.handleMessage.mock.calls[0][0]).toMatchObject({ mentionedUserIds: ['u-alice'] });
  });

  it('resolves @DisplayName mentions from the conversation participants when none were declared', async () => {
    const deps = makeDeps();
    deps.prisma.participant.findMany.mockResolvedValue([
      { userId: 'u-paul', displayName: 'Paul', user: { id: 'u-paul', username: 'paul', displayName: 'Paul' } },
      { userId: 'u-ghost', displayName: null, user: null },
    ]);
    deps.mentionService.extractMentionsWithParticipants.mockReturnValue(['paul']);
    deps.mentionService.resolveUsernames.mockResolvedValue(new Map([['paul', { id: 'u-paul' }]]));

    await handleAgentResponse(deps, makeResponse({ content: '@Paul tu as vu ?' }));

    expect(deps.mentionService.extractMentionsWithParticipants).toHaveBeenCalledWith('@Paul tu as vu ?', [
      { userId: 'u-paul', username: 'paul', displayName: 'Paul' },
    ]);
    expect(deps.messagingService.handleMessage.mock.calls[0][0]).toMatchObject({ mentionedUserIds: ['u-paul'] });
  });

  it('falls back on the username when a participant has no display name', async () => {
    const deps = makeDeps();
    deps.prisma.participant.findMany.mockResolvedValue([
      { userId: 'u-disp-null', displayName: null, user: { id: 'u-disp-null', username: 'usernameonly', displayName: null } },
    ]);
    deps.mentionService.extractMentionsWithParticipants.mockReturnValue([]);

    await handleAgentResponse(deps, makeResponse({ content: '@usernameonly ?' }));

    expect(deps.mentionService.extractMentionsWithParticipants).toHaveBeenCalledWith('@usernameonly ?', [
      { userId: 'u-disp-null', username: 'usernameonly', displayName: 'usernameonly' },
    ]);
  });

  it('posts the message without mentions when the participant lookup for @mentions fails', async () => {
    const deps = makeDeps();
    deps.prisma.participant.findMany.mockRejectedValue(new Error('DB exploded in mention'));

    await handleAgentResponse(deps, makeResponse({ content: '@Paul tu as vu ?' }));

    expect(deps.mentionService.extractMentionsWithParticipants).not.toHaveBeenCalled();
    expect(deps.messagingService.handleMessage).toHaveBeenCalledTimes(1);
    expect(deps.messagingService.handleMessage.mock.calls[0][0].mentionedUserIds).toBeUndefined();
  });

  it('never throws: a pipeline crash is logged, not propagated', async () => {
    const deps = makeDeps();
    deps.messagingService.handleMessage.mockRejectedValue(new Error('boom'));
    await expect(handleAgentResponse(deps, makeResponse())).resolves.toBeNull();
  });
});

describe('handleAgentResponse — illustration (#6192)', () => {
  it('uploads the resolved article image as the borrowed user and attaches it to the message', async () => {
    const deps = makeDeps();
    deps.resolveIllustration.mockResolvedValue({
      buffer: JPEG, mimeType: 'image/jpeg', filename: 'bonaberi.jpg', sourceUrl: ARTICLE, imageUrl: 'https://cdn.example/bonaberi.jpg',
    });

    await handleAgentResponse(deps, makeResponse({ illustration: { sourceUrl: ARTICLE } }));

    expect(deps.resolveIllustration).toHaveBeenCalledWith(ARTICLE);
    expect(deps.attachmentService.uploadFile).toHaveBeenCalledWith(
      { buffer: JPEG, filename: 'bonaberi.jpg', mimeType: 'image/jpeg', size: JPEG.length },
      USER,
    );
    expect(deps.messagingService.handleMessage.mock.calls[0][0]).toMatchObject({ attachmentIds: ['att-1'] });
    expect(deps.broadcastNewMessage).toHaveBeenCalledTimes(1);
  });

  it('posts a text-only message when no image can be resolved', async () => {
    const deps = makeDeps();
    await handleAgentResponse(deps, makeResponse({ illustration: { sourceUrl: ARTICLE } }));
    expect(deps.attachmentService.uploadFile).not.toHaveBeenCalled();
    expect(deps.messagingService.handleMessage.mock.calls[0][0]).not.toHaveProperty('attachmentIds');
    expect(deps.broadcastNewMessage).toHaveBeenCalledTimes(1);
  });

  it('posts a text-only message when the resolver throws', async () => {
    const deps = makeDeps();
    deps.resolveIllustration.mockRejectedValue(new Error('dns'));
    await handleAgentResponse(deps, makeResponse({ illustration: { sourceUrl: ARTICLE } }));
    expect(deps.messagingService.handleMessage).toHaveBeenCalledTimes(1);
    expect(deps.messagingService.handleMessage.mock.calls[0][0]).not.toHaveProperty('attachmentIds');
  });

  it('posts a text-only message when the upload is refused (signature, size)', async () => {
    const deps = makeDeps();
    deps.resolveIllustration.mockResolvedValue({ buffer: JPEG, mimeType: 'image/jpeg', filename: 'x.jpg', sourceUrl: ARTICLE, imageUrl: 'https://cdn.example/x.jpg' });
    deps.attachmentService.uploadFile.mockRejectedValue(new Error('Signature ne correspond pas'));
    await handleAgentResponse(deps, makeResponse({ illustration: { sourceUrl: ARTICLE } }));
    expect(deps.messagingService.handleMessage).toHaveBeenCalledTimes(1);
    expect(deps.messagingService.handleMessage.mock.calls[0][0]).not.toHaveProperty('attachmentIds');
  });

  it('does not touch the resolver when the response carries no illustration', async () => {
    const deps = makeDeps();
    await handleAgentResponse(deps, makeResponse());
    expect(deps.resolveIllustration).not.toHaveBeenCalled();
  });
});

describe('handleAgentResponse — budget global de l\'illustration (#6198)', () => {
  it('posts a text-only message once the budget elapses, without waiting for the resolver to settle', async () => {
    const deps = makeDeps({ illustrationBudgetMs: 20 });
    deps.resolveIllustration.mockReturnValue(new Promise<never>(() => {})); // never settles
    const startedAt = Date.now();

    await handleAgentResponse(deps, makeResponse({ illustration: { sourceUrl: ARTICLE } }));

    expect(Date.now() - startedAt).toBeLessThan(500);
    expect(deps.attachmentService.uploadFile).not.toHaveBeenCalled();
    expect(deps.messagingService.handleMessage.mock.calls[0][0]).not.toHaveProperty('attachmentIds');
    expect(deps.broadcastNewMessage).toHaveBeenCalledTimes(1);
  });

  it('posts a text-only message when the upload alone exceeds the remaining budget', async () => {
    const deps = makeDeps({ illustrationBudgetMs: 20 });
    deps.resolveIllustration.mockResolvedValue({ buffer: JPEG, mimeType: 'image/jpeg', filename: 'x.jpg', sourceUrl: ARTICLE, imageUrl: 'https://cdn.example/x.jpg' });
    deps.attachmentService.uploadFile.mockReturnValue(new Promise<never>(() => {})); // never settles

    await handleAgentResponse(deps, makeResponse({ illustration: { sourceUrl: ARTICLE } }));

    expect(deps.messagingService.handleMessage.mock.calls[0][0]).not.toHaveProperty('attachmentIds');
  });

  // #19956 — la loi « un échec de liaison fait ÉCHOUER l'envoi » suppose un
  // appelant qui REJOUE. Des trois producteurs d'`attachmentIds`, ce pont est
  // le seul sans outbox, sans `clientMessageId` et sans file : sans ce repli,
  // une illustration qui ne se lie pas coûterait la RÉPONSE ENTIÈRE de
  // l'agent, texte compris, et personne ne la redemanderait.
  it('rejoue SANS l’illustration quand l’envoi avec elle est refusé — l’agent parle, dégradé', async () => {
    const deps = makeDeps();
    deps.resolveIllustration.mockResolvedValue({
      buffer: JPEG, mimeType: 'image/jpeg', filename: 'x.jpg', sourceUrl: ARTICLE, imageUrl: 'https://cdn.example/x.jpg',
    });
    deps.messagingService.handleMessage
      .mockResolvedValueOnce({ success: false, error: 'link failed' })
      .mockResolvedValue({ success: true, data: { id: 'msg-1', createdAt: new Date('2026-09-12T10:00:00Z'), content: 'x' } });

    await handleAgentResponse(deps, makeResponse({ illustration: { sourceUrl: ARTICLE } }));

    expect(deps.messagingService.handleMessage).toHaveBeenCalledTimes(2);
    expect(deps.messagingService.handleMessage.mock.calls[0][0]).toMatchObject({ attachmentIds: ['att-1'] });
    expect(deps.messagingService.handleMessage.mock.calls[1][0]).not.toHaveProperty('attachmentIds');
    expect(deps.broadcastNewMessage).toHaveBeenCalledTimes(1);
  });

  it('ne rejoue PAS quand il n’y avait aucune illustration à retirer', async () => {
    const deps = makeDeps();
    deps.messagingService.handleMessage.mockResolvedValue({ success: false, error: 'nope' });

    await handleAgentResponse(deps, makeResponse());

    expect(deps.messagingService.handleMessage).toHaveBeenCalledTimes(1);
    expect(deps.broadcastNewMessage).not.toHaveBeenCalled();
  });

  it('still uploads the image when it resolves well within budget', async () => {
    const deps = makeDeps({ illustrationBudgetMs: 5_000 });
    deps.resolveIllustration.mockResolvedValue({ buffer: JPEG, mimeType: 'image/jpeg', filename: 'x.jpg', sourceUrl: ARTICLE, imageUrl: 'https://cdn.example/x.jpg' });

    await handleAgentResponse(deps, makeResponse({ illustration: { sourceUrl: ARTICLE } }));

    expect(deps.messagingService.handleMessage.mock.calls[0][0]).toMatchObject({ attachmentIds: ['att-1'] });
  });
});

/**
 * #22270 — LA RÉPONSE DE L'AGENT PART SANS SA CITATION PLUTÔT QUE DE SE PERDRE.
 *
 * Mesuré en production le 2026-12-06 : l'agent a produit un `replyToId` égal à
 * un NOM (« anike yasmine »), la passerelle a levé `Malformed ObjectID`, et sa
 * réponse n'est jamais partie — `[Agent] handleMessage failed — … La lecture
 * n'a pas confirmé le message cité`. La forme est maintenant refusée proprement
 * par `admitAttachmentReply`, ce qui transforme une exception en refus motivé
 * et ne change rien au fait que **l'agent se taisait**.
 *
 * La décision est celle de #19956, appliquée au second champ que l'agent peut
 * se tromper à produire : **l'agent parle, dégradé, plutôt que de se taire.**
 * Il n'a ni outbox, ni `clientMessageId`, ni file — personne ne redemandera sa
 * réponse.
 *
 * Et c'est UN mécanisme, pas deux : valider la forme du `replyToId` dans le
 * pont ne couvrirait que l'identifiant MALFORMÉ, pendant qu'une citation
 * supprimée, portée par une autre conversation ou interdite (avis de capture)
 * perdrait encore la réponse entière. Le rejeu couvre les quatre.
 */
describe('handleAgentResponse — citation refusée (#22270)', () => {
  const CITED = '507f1f77bcf86cd799439044';

  it('rejoue SANS la citation quand l’envoi avec elle est refusé — l’agent parle, dégradé', async () => {
    const deps = makeDeps();
    deps.messagingService.handleMessage
      .mockResolvedValueOnce({ success: false, error: 'La lecture n’a pas confirmé le message cité' })
      .mockResolvedValue({ success: true, data: { id: 'msg-1', createdAt: new Date('2026-09-12T10:00:00Z'), content: 'x' } });

    await handleAgentResponse(deps, makeResponse({ replyToId: 'anike yasmine' }));

    expect(deps.messagingService.handleMessage).toHaveBeenCalledTimes(2);
    expect(deps.messagingService.handleMessage.mock.calls[0][0]).toMatchObject({ replyToId: 'anike yasmine' });
    expect(deps.messagingService.handleMessage.mock.calls[1][0]).not.toHaveProperty('replyToId');
    expect(deps.broadcastNewMessage).toHaveBeenCalledTimes(1);
  });

  it('ne rejoue pas quand la citation est passée — un envoi admis ne se rejoue jamais', async () => {
    const deps = makeDeps();

    await handleAgentResponse(deps, makeResponse({ replyToId: CITED }));

    expect(deps.messagingService.handleMessage).toHaveBeenCalledTimes(1);
    expect(deps.messagingService.handleMessage.mock.calls[0][0]).toMatchObject({ replyToId: CITED });
  });

  it('perd l’illustration AVANT la citation, puis les deux — l’ordre est celui du moins coûteux d’abord', async () => {
    const deps = makeDeps();
    deps.resolveIllustration.mockResolvedValue({
      buffer: JPEG, mimeType: 'image/jpeg', filename: 'x.jpg', sourceUrl: ARTICLE, imageUrl: 'https://cdn.example/x.jpg',
    });
    deps.messagingService.handleMessage
      .mockResolvedValueOnce({ success: false, error: 'link failed' })
      .mockResolvedValueOnce({ success: false, error: 'La lecture n’a pas confirmé le message cité' })
      .mockResolvedValue({ success: true, data: { id: 'msg-1', createdAt: new Date('2026-09-12T10:00:00Z'), content: 'x' } });

    await handleAgentResponse(deps, makeResponse({ replyToId: 'anike yasmine', illustration: { sourceUrl: ARTICLE } }));

    const calls = deps.messagingService.handleMessage.mock.calls;
    expect(calls).toHaveLength(3);
    expect(calls[0][0]).toMatchObject({ attachmentIds: ['att-1'], replyToId: 'anike yasmine' });
    expect(calls[1][0]).not.toHaveProperty('attachmentIds');
    expect(calls[1][0]).toMatchObject({ replyToId: 'anike yasmine' });
    expect(calls[2][0]).not.toHaveProperty('attachmentIds');
    expect(calls[2][0]).not.toHaveProperty('replyToId');
    expect(deps.broadcastNewMessage).toHaveBeenCalledTimes(1);
  });

  it('se tait quand il n’y a plus rien à perdre — le texte seul refusé ne se rejoue pas', async () => {
    const deps = makeDeps();
    deps.messagingService.handleMessage.mockResolvedValue({ success: false, error: 'conversation fermée' });

    await handleAgentResponse(deps, makeResponse({ replyToId: 'anike yasmine' }));

    expect(deps.messagingService.handleMessage).toHaveBeenCalledTimes(2);
    expect(deps.broadcastNewMessage).not.toHaveBeenCalled();
  });
});

/**
 * #23587 — LA NON-MÉPRISE DU PONT EST ACCIDENTELLE, DONC ELLE SE GARDE.
 *
 * `conversationParticipantsForMention` rend `[]` quand sa lecture échoue, et
 * sans participants le parseur passe en mode agnostique : `@Alice Dupont` y
 * devient `alice`, donc le membre dont le username EST `alice` — un AUTRE que
 * celui que l'agent nommait (mesuré sur la chaîne réelle, c'est le défaut que
 * #23587 ferme sur le chemin des messages). Ce pont n'y tombe pas, et pour une
 * seule raison : il s'arrête sur `participants.length === 0` AVANT d'appeler le
 * parseur.
 *
 * C'est une non-fuite accidentelle, donc un piège armé : la première personne
 * qui retire cette garde pour « faire marcher les @handle » ouvre la méprise
 * sans qu'aucun autre témoin ne tombe. Celui-ci l'obligera à voir ce qu'elle
 * ouvre.
 */
describe('handleAgentResponse — mentions et liste illisible (#23587)', () => {
  it('ne nomme personne quand la liste des mentionnables est illisible', async () => {
    const deps = makeDeps();
    deps.prisma.participant.findMany.mockRejectedValue(new Error('ECONNRESET'));

    await handleAgentResponse(deps, makeResponse({ content: 'bonjour @Alice Dupont' }));

    expect(deps.mentionService.extractMentionsWithParticipants).not.toHaveBeenCalled();
    expect(deps.mentionService.resolveUsernames).not.toHaveBeenCalled();
    expect(deps.messagingService.handleMessage.mock.calls[0][0]).not.toHaveProperty('mentionedUserIds', expect.anything());
  });

  it('ne nomme personne non plus quand la conversation n’a aucun membre inscrit', async () => {
    const deps = makeDeps();
    deps.prisma.participant.findMany.mockResolvedValue([]);

    await handleAgentResponse(deps, makeResponse({ content: 'bonjour @Alice Dupont' }));

    expect(deps.mentionService.extractMentionsWithParticipants).not.toHaveBeenCalled();
  });
});
