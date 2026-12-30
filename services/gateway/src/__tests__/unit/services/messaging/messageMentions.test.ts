/**
 * `resolveMessageMentions` — la source unique de `Message.validatedMentions`,
 * des lignes `Mention` et du lot d'ids que l'éventail de notifications
 * transforme en push.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { NO_SEALED_QUOTE } from '../../../../socketio/quotedEphemeralAudience';
import { resolveMessageMentions, replaceMessageMentions, reconcileEditedMentions } from '../../../../services/messaging/messageMentions';

const MESSAGE = { id: 'msg-1', conversationId: 'conv-1', senderId: 'part-1' };
// #14066 — l'expéditeur est un membre ACTIF de la conversation du message :
// sinon il ne cite personne.
const ACTIVE_SENDER = { userId: 'u-sender', isActive: true, conversationId: 'conv-1' };

function makePrisma(overrides: Record<string, any> = {}) {
  return {
    participant: {
      // #20897 — `participant.findMany` sert DEUX lectures depuis ce lot : les
      // participations, et les porteurs d'une DEMANDE EN ATTENTE
      // (`messageRequestAt` dans le `where`, sans clause d'activité). Rendre les
      // mêmes lignes aux deux ferait passer Alice pour une demande en attente,
      // donc la retiendrait — un rouge qui n'a rien à voir avec ce que ces
      // témoins mesurent.
      findMany: jest.fn<any>(async (args: any) =>
        'messageRequestAt' in (args?.where ?? {})
          ? []
          : [{ userId: 'u-alice', displayName: 'Alice', user: { id: 'u-alice', username: 'alice', displayName: 'Alice' } }],
      ),
      findUnique: jest.fn<any>().mockResolvedValue(ACTIVE_SENDER),
    },
    user: { findMany: jest.fn<any>().mockResolvedValue([]) },
    // Cycle 123 bis — la notification d'un ENTRANT relit les drapeaux de
    // PROTECTION du message édité, et la relecture est fail-CLOSED : sans ce
    // délégué, tout message passerait pour protégé et l'aperçu servi serait un
    // placeholder. Le double sert donc un message ORDINAIRE par défaut.
    message: {
      update: jest.fn<any>().mockResolvedValue(undefined),
      findUnique: jest.fn<any>().mockResolvedValue({
        messageType: 'text', isEncrypted: false, isViewOnce: false,
        isBlurred: false, effectFlags: 0, expiresAt: null,
        createdAt: new Date('2026-08-24T10:00:00Z'),
      }),
    },
    mention: {
      findMany: jest.fn<any>().mockResolvedValue([]),
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    ...overrides,
  } as any;
}

function makeMentionService(overrides: Record<string, any> = {}) {
  return {
    extractMentionsWithParticipants: jest.fn<any>().mockReturnValue(['alice']),
    resolveUsernames: jest.fn<any>().mockResolvedValue(
      new Map([['alice', { id: 'u-alice', username: 'alice' }]])
    ),
    validateMentionPermissions: jest.fn<any>().mockResolvedValue({ validUserIds: ['u-alice'] }),
    createMentions: jest.fn<any>().mockResolvedValue(undefined),
    ...overrides,
  } as any;
}

describe('resolveMessageMentions — court-circuit', () => {
  it('ne touche NI la base NI le service quand le contenu ne porte aucun @', async () => {
    const prisma = makePrisma();
    const mentionService = makeMentionService();

    const result = await resolveMessageMentions({
      prisma, mentionService, message: MESSAGE, content: 'bonjour tout le monde',
    });

    expect(result).toEqual({ validatedUserIds: [], validatedUsernames: [], newlyMentionedUserIds: [], reconciled: true });
    expect(prisma.participant.findMany).not.toHaveBeenCalled();
    expect(mentionService.extractMentionsWithParticipants).not.toHaveBeenCalled();
    expect(prisma.message.update).not.toHaveBeenCalled();
  });

  // La garde vit dans l'unité, pas chez l'appelant : un écrivain qui l'oublierait
  // ferait payer quatre requêtes à chaque message sans mention.
  it('travaille malgré un contenu sans @ dès que des mentions explicites sont fournies', async () => {
    const prisma = makePrisma({
      user: { findMany: jest.fn<any>().mockResolvedValue([{ id: 'u-alice', username: 'alice' }]) },
    });
    const mentionService = makeMentionService();

    const result = await resolveMessageMentions({
      prisma, mentionService, message: MESSAGE,
      content: 'sans arobase', explicitMentionedUserIds: ['u-alice'],
    });

    expect(result.validatedUserIds).toEqual(['u-alice']);
    expect(result.validatedUsernames).toEqual(['alice']);
    expect(mentionService.extractMentionsWithParticipants).not.toHaveBeenCalled();
  });

  // Le plafond appartient à la RÉSOLUTION, pas au transport : l'extraction
  // depuis le contenu tronque à `MAX_MENTIONS_PER_MESSAGE` depuis toujours
  // (`MentionService`, deux sites), la liste EXPLICITE n'était bornée nulle
  // part. L'écart était sans conséquence tant qu'elle n'était honorée que par
  // REST ; le déclarer sur le transport socket — celui qui porte le trafic —
  // aurait ouvert une entrée non bornée de plus.
  //
  // Elle TRONQUE comme l'extraction plutôt que de rejeter l'envoi : les deux
  // sources décrivent la même intention, et un message ne doit pas échouer pour
  // avoir nommé trop de monde là où l'autre chemin en retient cinquante.
  it('tronque la liste explicite au même plafond que l’extraction', async () => {
    const explicit = Array.from({ length: 60 }, (_, i) => `u-${i}`);
    const prisma = makePrisma({
      user: { findMany: jest.fn<any>().mockResolvedValue([]) },
    });
    const mentionService = makeMentionService({
      validateMentionPermissions: jest.fn<any>().mockResolvedValue({ validUserIds: [] }),
    });

    await resolveMessageMentions({
      prisma, mentionService, message: MESSAGE,
      content: 'sans arobase', explicitMentionedUserIds: explicit,
    });

    const candidates = mentionService.validateMentionPermissions.mock.calls[0][1];
    expect(candidates).toHaveLength(50);
    expect(candidates[0]).toBe('u-0');
    expect(candidates).not.toContain('u-50');
  });

  // Le plafond compte des PERSONNES, comme son nom le dit (#17073). L'autre
  // source de la même donnée ne peut PAS porter deux fois la même personne :
  // l'extraction passe par une carte `username → user`. La liste explicite,
  // elle, pouvait — et `slice(0, 50)` bornait alors cinquante COPIES, si bien
  // qu'une charge `[victime ×50]` consommait tout le plafond pour un seul
  // destinataire. Le témoin du plafond ci-dessus ne pouvait pas le voir : ses
  // soixante entrées sont toutes distinctes.
  it('le plafond compte des personnes, pas des occurrences', async () => {
    const explicit = [...Array.from({ length: 60 }, () => 'u-victime'), 'u-autre'];
    const prisma = makePrisma({ user: { findMany: jest.fn<any>().mockResolvedValue([]) } });
    const mentionService = makeMentionService({
      validateMentionPermissions: jest.fn<any>().mockResolvedValue({ validUserIds: [] }),
    });

    await resolveMessageMentions({
      prisma, mentionService, message: MESSAGE,
      content: 'sans arobase', explicitMentionedUserIds: explicit,
    });

    expect(mentionService.validateMentionPermissions.mock.calls[0][1]).toEqual(['u-victime', 'u-autre']);
  });

  it('rend le lot vide sans service de mentions câblé', async () => {
    const prisma = makePrisma();

    const result = await resolveMessageMentions({
      prisma, mentionService: undefined, message: MESSAGE, content: 'salut @alice',
    });

    expect(result).toEqual({ validatedUserIds: [], validatedUsernames: [], newlyMentionedUserIds: [], reconciled: false });
    expect(prisma.message.update).not.toHaveBeenCalled();
  });
});

describe('resolveMessageMentions — chemin nominal', () => {
  it('crée les lignes Mention, persiste les usernames et rend les ids', async () => {
    const prisma = makePrisma();
    const mentionService = makeMentionService();

    const result = await resolveMessageMentions({
      prisma, mentionService, message: MESSAGE, content: 'salut @alice',
    });

    expect(mentionService.createMentions).toHaveBeenCalledWith('msg-1', ['u-alice']);
    expect(prisma.message.update).toHaveBeenCalledWith({
      where: { id: 'msg-1' },
      data: { validatedMentions: ['alice'] },
    });
    expect(result).toEqual({
      validatedUserIds: ['u-alice'],
      validatedUsernames: ['alice'],
      newlyMentionedUserIds: ['u-alice'],
      reconciled: true,
    });
  });

  // Le parseur résout `@Display Name` autant que `@handle` : sans la liste des
  // participants il ne voit que les handles bruts.
  it('nourrit le parseur avec les participants inscrits de la conversation', async () => {
    const prisma = makePrisma();
    const mentionService = makeMentionService();

    await resolveMessageMentions({ prisma, mentionService, message: MESSAGE, content: 'salut @Alice' });

    expect(mentionService.extractMentionsWithParticipants).toHaveBeenCalledWith(
      'salut @Alice',
      [{ userId: 'u-alice', username: 'alice', displayName: 'Alice' }]
    );
  });

  // `message.senderId` est un `Participant.id` (c'est ce que la colonne
  // `Message.senderId` référence), mais la validation compare l'expéditeur aux
  // `Participant.userId` des membres — donc à des `User.id`. Lui passer le
  // `Participant.id` compare deux espaces disjoints : la règle « on ne se
  // mentionne pas soi-même » d'une conversation directe ne se déclenche jamais.
  it('valide les permissions contre l’identité UTILISATEUR de l’expéditeur, pas son participant', async () => {
    const prisma = makePrisma();
    const mentionService = makeMentionService();

    await resolveMessageMentions({ prisma, mentionService, message: MESSAGE, content: 'salut @alice' });

    expect(prisma.participant.findUnique).toHaveBeenCalledWith({
      where: { id: 'part-1' },
      select: { userId: true, isActive: true, bannedAt: true, conversationId: true },
    });
    expect(mentionService.validateMentionPermissions).toHaveBeenCalledWith('conv-1', ['u-alice'], 'u-sender');
  });

  // Un expéditeur anonyme n'a aucun `User.id` : il ne peut être personne des
  // mentionnés, et la validation doit le savoir plutôt que de recevoir un id
  // d'un autre espace qui ne correspondra jamais par hasard.
  it('passe null quand l’expéditeur est anonyme', async () => {
    const prisma = makePrisma({
      participant: {
        findMany: jest.fn<any>().mockResolvedValue([
          { userId: 'u-alice', displayName: 'Alice', user: { id: 'u-alice', username: 'alice', displayName: 'Alice' } },
        ]),
        findUnique: jest.fn<any>().mockResolvedValue({ userId: null, isActive: true, conversationId: 'conv-1' }),
      },
    });
    const mentionService = makeMentionService();

    await resolveMessageMentions({ prisma, mentionService, message: MESSAGE, content: 'salut @alice' });

    expect(mentionService.validateMentionPermissions).toHaveBeenCalledWith('conv-1', ['u-alice'], null);
  });

  // La résolution est une requête de plus : elle ne doit être payée que par les
  // messages qui nomment réellement quelqu'un.
  it('ne résout pas l’expéditeur quand l’extraction ne retient personne', async () => {
    const prisma = makePrisma();
    const mentionService = makeMentionService({
      extractMentionsWithParticipants: jest.fn<any>().mockReturnValue([]),
    });

    await resolveMessageMentions({ prisma, mentionService, message: MESSAGE, content: 'salut @fantome' });

    expect(prisma.participant.findUnique).not.toHaveBeenCalled();
    expect(mentionService.validateMentionPermissions).not.toHaveBeenCalled();
  });

  // `validatedMentions` est ce dont le client se sert pour SURLIGNER. Y laisser
  // un mentionné rejeté par la validation surlignerait quelqu'un qui n'a reçu
  // ni ligne `Mention` ni notification.
  it('ne persiste que les usernames retenus par la validation', async () => {
    const prisma = makePrisma();
    const mentionService = makeMentionService({
      extractMentionsWithParticipants: jest.fn<any>().mockReturnValue(['alice', 'mallory']),
      resolveUsernames: jest.fn<any>().mockResolvedValue(new Map([
        ['alice', { id: 'u-alice', username: 'alice' }],
        ['mallory', { id: 'u-mallory', username: 'mallory' }],
      ])),
      validateMentionPermissions: jest.fn<any>().mockResolvedValue({ validUserIds: ['u-alice'] }),
    });

    const result = await resolveMessageMentions({
      prisma, mentionService, message: MESSAGE, content: 'salut @alice et @mallory',
    });

    expect(result.validatedUsernames).toEqual(['alice']);
    expect(prisma.message.update).toHaveBeenCalledWith({
      where: { id: 'msg-1' },
      data: { validatedMentions: ['alice'] },
    });
  });

  it('n’écrit rien quand la validation ne retient personne', async () => {
    const prisma = makePrisma();
    const mentionService = makeMentionService({
      validateMentionPermissions: jest.fn<any>().mockResolvedValue({ validUserIds: [] }),
    });

    const result = await resolveMessageMentions({
      prisma, mentionService, message: MESSAGE, content: 'salut @ghost',
    });

    expect(result.validatedUserIds).toEqual([]);
    expect(mentionService.createMentions).not.toHaveBeenCalled();
    expect(prisma.message.update).not.toHaveBeenCalled();
  });

  it('n’écrit rien quand aucun username extrait ne résout vers un utilisateur', async () => {
    const prisma = makePrisma();
    const mentionService = makeMentionService({
      extractMentionsWithParticipants: jest.fn<any>().mockReturnValue(['ghost']),
      resolveUsernames: jest.fn<any>().mockResolvedValue(new Map()),
    });

    const result = await resolveMessageMentions({
      prisma, mentionService, message: MESSAGE, content: 'salut @ghost',
    });

    expect(result.validatedUserIds).toEqual([]);
    expect(mentionService.validateMentionPermissions).not.toHaveBeenCalled();
    expect(prisma.message.update).not.toHaveBeenCalled();
  });
});

describe('resolveMessageMentions — dégradations', () => {
  // CE TÉMOIN DISAIT L'INVERSE JUSQU'À #23587, et il gelait un défaut.
  //
  // Il attestait « dégrade vers une liste de participants vide quand leur
  // lecture échoue » : le parseur appelé avec `[]`, et `u-alice` validé. La
  // raison écrite sur le site était « perdre les mentions par nom d'affichage
  // vaut mieux que perdre le message » — mais le code ne perdait pas, il se
  // TROMPAIT DE PERSONNE. Mesuré sur la chaîne réelle : sans participants,
  // `@Alice Dupont` devient `['alice']`, donc le membre dont le username EST
  // `alice`, qui reçoit la ligne `Mention`, le surlignage servi à tout le fil
  // et la notification qui perce la sourdine. Et à l'ÉDITION, le même vide
  // faisait de TOUS les mentionnés des partants : leurs lignes étaient
  // SUPPRIMÉES.
  //
  // Une lecture illisible n'établit donc plus rien (`reconciled: false`), et
  // l'appelant garde ce que la base porte.
  it('n’établit rien, et n’appelle pas le parseur, quand la lecture des mentionnables échoue', async () => {
    const prisma = makePrisma({
      participant: {
        findMany: jest.fn<any>().mockRejectedValue(new Error('mongo down')),
        findUnique: jest.fn<any>().mockResolvedValue(ACTIVE_SENDER),
      },
    });
    const mentionService = makeMentionService();
    const onError = jest.fn();

    const result = await resolveMessageMentions({
      prisma, mentionService, message: MESSAGE, content: 'salut @alice', onError,
    });

    expect(mentionService.extractMentionsWithParticipants).not.toHaveBeenCalled();
    expect(result.validatedUserIds).toEqual([]);
    expect(result.reconciled).toBe(false);
    expect(mentionService.createMentions).not.toHaveBeenCalled();
    expect(prisma.message.update).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalled();
  });

  it('ne lève jamais et signale par onError quand une écriture échoue', async () => {
    const prisma = makePrisma({
      message: { update: jest.fn<any>().mockRejectedValue(new Error('write failed')) },
    });
    const mentionService = makeMentionService();
    const onError = jest.fn();

    const result = await resolveMessageMentions({
      prisma, mentionService, message: MESSAGE, content: 'salut @alice', onError,
    });

    expect(result).toEqual({ validatedUserIds: [], validatedUsernames: [], newlyMentionedUserIds: [], reconciled: false });
    expect(onError).toHaveBeenCalledWith(expect.any(Error));
  });

  it('ne lève jamais sans onError fourni', async () => {
    const prisma = makePrisma({
      message: { update: jest.fn<any>().mockRejectedValue(new Error('write failed')) },
    });

    await expect(
      resolveMessageMentions({ prisma, mentionService: makeMentionService(), message: MESSAGE, content: 'salut @alice' })
    ).resolves.toEqual({ validatedUserIds: [], validatedUsernames: [], newlyMentionedUserIds: [], reconciled: false });
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// `replaceMessageMentions` — l'édition. L'ancien lot doit disparaître, donc PAS
// de court-circuit : un contenu édité qui ne porte plus aucun `@` doit effacer
// le champ, pas le laisser tel quel.
// ═══════════════════════════════════════════════════════════════════════════════

describe('replaceMessageMentions — réconciliation', () => {
  // Purger pour recréer donnerait un `mentionedAt` neuf aux mentionnés
  // INCHANGÉS, or c'est l'axe de tri de l'inbox : une mention de trois jours
  // remonterait en tête parce que l'auteur a corrigé une faute de frappe.
  it('ne supprime que les partants et ne crée que les entrants', async () => {
    const prisma = makePrisma({
      mention: {
        findMany: jest.fn<any>().mockResolvedValue([
          { mentionedUserId: 'u-alice' },
          { mentionedUserId: 'u-bob' },
        ]),
        deleteMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
      },
    });
    const mentionService = makeMentionService({
      extractMentionsWithParticipants: jest.fn<any>().mockReturnValue(['alice', 'carol']),
      resolveUsernames: jest.fn<any>().mockResolvedValue(new Map([
        ['alice', { id: 'u-alice', username: 'alice' }],
        ['carol', { id: 'u-carol', username: 'carol' }],
      ])),
      validateMentionPermissions: jest.fn<any>().mockResolvedValue({ validUserIds: ['u-alice', 'u-carol'] }),
    });

    const result = await replaceMessageMentions({
      prisma, mentionService, message: MESSAGE, content: 'salut @alice et @carol',
    });

    expect(prisma.mention.deleteMany).toHaveBeenCalledWith({
      where: { messageId: 'msg-1', mentionedUserId: { in: ['u-bob'] } },
    });
    expect(mentionService.createMentions).toHaveBeenCalledWith('msg-1', ['u-carol']);
    expect(result.newlyMentionedUserIds).toEqual(['u-carol']);
  });

  it('ne touche à aucune ligne quand l’ensemble des mentionnés est inchangé', async () => {
    const prisma = makePrisma({
      mention: {
        findMany: jest.fn<any>().mockResolvedValue([{ mentionedUserId: 'u-alice' }]),
        deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
      },
    });
    const mentionService = makeMentionService();

    const result = await replaceMessageMentions({
      prisma, mentionService, message: MESSAGE, content: 'salut @alice, typo corrigée',
    });

    expect(prisma.mention.deleteMany).not.toHaveBeenCalled();
    expect(mentionService.createMentions).toHaveBeenCalledWith('msg-1', []);
    expect(result.newlyMentionedUserIds).toEqual([]);
    expect(result.validatedUsernames).toEqual(['alice']);
  });

  // Le défaut que cette unité corrige : le chemin d'édition extrayait les
  // handles bruts seulement, donc éditer un message contenant `@John Doe`
  // détruisait la mention que la création avait validée.
  it('résout les mentions par nom d’affichage, comme le chemin de création', async () => {
    const prisma = makePrisma({
      participant: {
        findMany: jest.fn<any>().mockResolvedValue([
          { userId: 'u-john', displayName: 'John Doe', user: { id: 'u-john', username: 'john', displayName: 'John Doe' } },
        ]),
        findUnique: jest.fn<any>().mockResolvedValue(ACTIVE_SENDER),
      },
      mention: {
        findMany: jest.fn<any>().mockResolvedValue([{ mentionedUserId: 'u-john' }]),
        deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
      },
    });
    const mentionService = makeMentionService({
      extractMentionsWithParticipants: jest.fn<any>().mockReturnValue(['john']),
      resolveUsernames: jest.fn<any>().mockResolvedValue(new Map([['john', { id: 'u-john', username: 'john' }]])),
      validateMentionPermissions: jest.fn<any>().mockResolvedValue({ validUserIds: ['u-john'] }),
    });

    const result = await replaceMessageMentions({
      prisma, mentionService, message: MESSAGE, content: 'salut @John Doe, corrigé',
    });

    expect(mentionService.extractMentionsWithParticipants).toHaveBeenCalledWith(
      'salut @John Doe, corrigé',
      [{ userId: 'u-john', username: 'john', displayName: 'John Doe' }]
    );
    expect(result.validatedUsernames).toEqual(['john']);
    expect(prisma.mention.deleteMany).not.toHaveBeenCalled();
    expect(prisma.message.update).toHaveBeenCalledWith({
      where: { id: 'msg-1' },
      data: { validatedMentions: ['john'] },
    });
  });

  // Le contraire exact du chemin de création, où ne rien écrire est la bonne
  // réponse : ici le champ portait un lot qui n'est plus vrai.
  it('efface le champ quand le contenu édité ne porte plus aucune mention', async () => {
    const prisma = makePrisma({
      mention: {
        findMany: jest.fn<any>().mockResolvedValue([{ mentionedUserId: 'u-alice' }]),
        deleteMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
      },
    });
    const mentionService = makeMentionService({
      extractMentionsWithParticipants: jest.fn<any>().mockReturnValue([]),
    });

    const result = await replaceMessageMentions({
      prisma, mentionService, message: MESSAGE, content: 'plus de mention ici',
    });

    expect(result).toEqual({
      validatedUserIds: [], validatedUsernames: [], newlyMentionedUserIds: [], reconciled: true,
    });
    expect(prisma.mention.deleteMany).toHaveBeenCalledWith({
      where: { messageId: 'msg-1', mentionedUserId: { in: ['u-alice'] } },
    });
    expect(prisma.message.update).toHaveBeenCalledWith({
      where: { id: 'msg-1' },
      data: { validatedMentions: [] },
    });
  });
});

/**
 * Le bloc remplacé purgeait les lignes AVANT de tenter quoi que ce soit, puis
 * remettait `validatedMentions: []` sur service absent comme sur simple
 * exception. Une panne transitoire détruisait donc des mentions que rien ne
 * reconstruit — personne ne relit le texte après coup.
 */
describe('replaceMessageMentions — une panne ne détruit rien', () => {
  it('préserve les mentions existantes quand aucun service n’est câblé', async () => {
    const prisma = makePrisma({
      mention: {
        findMany: jest.fn<any>().mockResolvedValue([{ mentionedUserId: 'u-alice' }]),
        deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
      },
    });

    const result = await replaceMessageMentions({
      prisma, mentionService: null, message: MESSAGE, content: 'salut @alice',
    });

    expect(prisma.mention.deleteMany).not.toHaveBeenCalled();
    expect(prisma.message.update).not.toHaveBeenCalled();
    expect(result).toEqual({
      validatedUserIds: [], validatedUsernames: [], newlyMentionedUserIds: [], reconciled: false,
    });
  });

  it('préserve les mentions existantes quand la résolution échoue', async () => {
    const prisma = makePrisma({
      mention: {
        findMany: jest.fn<any>().mockResolvedValue([{ mentionedUserId: 'u-alice' }]),
        deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
      },
    });
    const mentionService = makeMentionService({
      resolveUsernames: jest.fn<any>().mockRejectedValue(new Error('mongo down')),
    });
    const onError = jest.fn();

    const result = await replaceMessageMentions({
      prisma, mentionService, message: MESSAGE, content: 'salut @alice', onError,
    });

    expect(prisma.mention.deleteMany).not.toHaveBeenCalled();
    expect(prisma.message.update).not.toHaveBeenCalled();
    expect(result.reconciled).toBe(false);
    expect(onError).toHaveBeenCalledWith(expect.any(Error));
  });

  // La lecture de l'ensemble précédent est la SEULE source de « qui est
  // nouveau » et de « qui est parti ». En échec, la réconciliation ne peut plus
  // garantir qu'elle ne détruit rien : elle s'abstient.
  it('s’abstient quand l’ensemble précédent est illisible', async () => {
    const prisma = makePrisma({
      mention: {
        findMany: jest.fn<any>().mockRejectedValue(new Error('mongo down')),
        deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
      },
    });
    const onError = jest.fn();

    const result = await replaceMessageMentions({
      prisma, mentionService: makeMentionService(), message: MESSAGE, content: 'salut @alice', onError,
    });

    expect(prisma.mention.deleteMany).not.toHaveBeenCalled();
    expect(prisma.message.update).not.toHaveBeenCalled();
    expect(result.reconciled).toBe(false);
    expect(onError).toHaveBeenCalledWith(expect.any(Error));
  });

  it('ne lève jamais, même sans onError fourni', async () => {
    const prisma = makePrisma({
      message: { update: jest.fn<any>().mockRejectedValue(new Error('down')) },
    });

    await expect(
      replaceMessageMentions({ prisma, mentionService: makeMentionService(), message: MESSAGE, content: 'salut @alice' })
    ).resolves.toEqual({
      validatedUserIds: [], validatedUsernames: [], newlyMentionedUserIds: [], reconciled: false,
    });
  });
});

/**
 * `reconcileEditedMentions` — la réconciliation ET le push aux entrants, soudés.
 *
 * Les deux moitiés n'ont de sens qu'ensemble : `newlyMentionedUserIds` est le
 * seul produit de la réconciliation que rien d'autre ne consomme. Les avoir
 * laissées séparées, c'est ce qui a permis au chemin socket — le transport
 * d'édition PRIMAIRE — de n'en appeler aucune des deux.
 */
describe('reconcileEditedMentions', () => {
  function makeEditPrisma(overrides: Record<string, any> = {}) {
    return makePrisma({
      userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
      conversation: {
        findUnique: jest.fn<any>().mockResolvedValue({
          participants: [{ userId: 'u-alice' }, { userId: 'u-sender' }, { userId: null }],
        }),
      },
      user: {
        findMany: jest.fn<any>().mockResolvedValue([]),
        findUnique: jest.fn<any>().mockResolvedValue({
          username: 'sender', displayName: 'Sender', avatar: null,
        }),
      },
      ...overrides,
    });
  }

  function makeNotifier() {
    return { createMentionNotificationsBatch: jest.fn<any>().mockResolvedValue(1) } as any;
  }

  it('réconcilie et ne notifie QUE les entrants', async () => {
    const prisma = makeEditPrisma();
    const notificationService = makeNotifier();

    const result = await reconcileEditedMentions({
      quote: NO_SEALED_QUOTE,
      prisma, mentionService: makeMentionService(), notificationService,
      message: MESSAGE, content: 'salut @alice', editorUserId: 'u-sender',
    });

    expect(result.reconciled).toBe(true);
    expect(result.newlyMentionedUserIds).toEqual(['u-alice']);
    expect(notificationService.createMentionNotificationsBatch).toHaveBeenCalledWith(
      ['u-alice'],
      {
        senderId: 'u-sender',
        senderProfile: { username: 'sender', displayName: 'Sender', avatar: null },
        messageContent: 'salut @alice',
        conversationId: 'conv-1',
        messageId: 'msg-1',
        // Témoin : un message ordinaire transmet `null`, jamais une échéance
        // inventée — le champ voyage TOUJOURS, pour que son absence ne puisse
        // pas se confondre avec « ce chemin ne le sait pas ».
        messageExpiresAt: null,
      },
      ['u-alice', 'u-sender']
    );
  });

  /**
   * #17074 — une DEMANDE de message en attente ne sonne pas, et l'ÉDITION était
   * la porte par laquelle elle sonnait quand même.
   *
   * La garde #14107 est posée sur l'éventail d'ENVOI (`messageNotificationFanOut`,
   * `messageRequestAt instanceof Date` ⇒ `silenced`) et sur l'événement socket
   * `mention:created` de l'édition (`MessageHandler`, par
   * `withoutPendingMessageRequests`) — pas sur l'éventail de NOTIFICATION de
   * cette même édition.
   *
   * Ce qu'un inconnu obtenait en éditant son message pour y ajouter `@cible` :
   * une notification `priority: 'high'`, donc bannière + e-mail immédiat si la
   * cible est hors ligne, et le texte édité ENTIER sur le fil push sous la clé
   * `content`, que la NSE iOS lit et PRÉ-ENREGISTRE en bulle dans sa base
   * locale. Le canal socket, lui, s'était tu.
   *
   * Le témoin ne peut pas être posé au cas nominal : sans demande en attente, la
   * garde absente et la garde juste rendent le même verdict.
   */
  it("n'annonce pas une mention ajoutée par édition au destinataire d'une demande en attente (#17074)", async () => {
    const prisma = makeEditPrisma({
      conversation: {
        findUnique: jest.fn<any>().mockResolvedValue({
          participants: [
            { userId: 'u-alice', messageRequestAt: new Date('2026-11-01T08:00:00Z') },
            { userId: 'u-sender', messageRequestAt: null },
          ],
        }),
      },
      // #20897 — la demande en attente ne se lit PLUS sur les participations
      // déjà relues : elle a sa propre lecture, SANS clause d'activité, parce
      // qu'une ligne `isActive: false` en porte une pour toujours (constat 1 de
      // l'audit). Le double la sert donc ici, sur le `where` qui la distingue.
      userMessageDeletion: { findMany: jest.fn(async () => []) },
      participant: {
        findMany: jest.fn<any>(async (args: any) =>
          'messageRequestAt' in (args?.where ?? {})
            ? [{ userId: 'u-alice' }]
            : [{ userId: 'u-alice', displayName: 'Alice', user: { id: 'u-alice', username: 'alice', displayName: 'Alice' } }],
        ),
        findUnique: jest.fn<any>().mockResolvedValue(ACTIVE_SENDER),
      },
    });
    const notificationService = makeNotifier();

    const result = await reconcileEditedMentions({
      quote: NO_SEALED_QUOTE,
      prisma, mentionService: makeMentionService(), notificationService,
      message: MESSAGE, content: 'salut @alice', editorUserId: 'u-sender',
    });

    // La réconciliation a bien eu lieu : c'est la NOTIFICATION qui se tait.
    expect(result.reconciled).toBe(true);
    expect(result.newlyMentionedUserIds).toEqual(['u-alice']);
    expect(notificationService.createMentionNotificationsBatch).not.toHaveBeenCalled();
  });

  it("n'annonce pas une mention ajoutée par édition à un compte supprimé qui reste membre (#18910)", async () => {
    const prisma = makeEditPrisma({
      conversation: {
        findUnique: jest.fn<any>().mockResolvedValue({
          participants: [
            { userId: 'u-alice', user: { isActive: false, deletedAt: new Date('2026-11-10T00:00:00Z') } },
            { userId: 'u-sender', user: { isActive: true, deletedAt: null } },
          ],
        }),
      },
    });
    const notificationService = makeNotifier();

    await reconcileEditedMentions({
      quote: NO_SEALED_QUOTE,
      prisma, mentionService: makeMentionService(), notificationService,
      message: MESSAGE, content: 'salut @alice', editorUserId: 'u-sender',
    });

    expect(notificationService.createMentionNotificationsBatch).not.toHaveBeenCalled();
  });

  it("n'annonce pas une mention ajoutée par édition à un compte désactivé seul qui reste membre (#14260)", async () => {
    const prisma = makeEditPrisma({
      conversation: {
        findUnique: jest.fn<any>().mockResolvedValue({
          participants: [
            { userId: 'u-alice', user: { isActive: true, deletedAt: null, deactivatedAt: new Date('2026-11-10T00:00:00Z') } },
            { userId: 'u-sender', user: { isActive: true, deletedAt: null, deactivatedAt: null } },
          ],
        }),
      },
    });
    const notificationService = makeNotifier();

    await reconcileEditedMentions({
      quote: NO_SEALED_QUOTE,
      prisma, mentionService: makeMentionService(), notificationService,
      message: MESSAGE, content: 'salut @alice', editorUserId: 'u-sender',
    });

    expect(notificationService.createMentionNotificationsBatch).not.toHaveBeenCalled();
  });

  it("la lecture des participants demande l'état du compte — sans lui, la garde ne peut pas tomber (#18910)", async () => {
    const prisma = makeEditPrisma();
    await reconcileEditedMentions({
      quote: NO_SEALED_QUOTE,
      prisma, mentionService: makeMentionService(), notificationService: makeNotifier(),
      message: MESSAGE, content: 'salut @alice', editorUserId: 'u-sender',
    });

    const [args] = prisma.conversation.findUnique.mock.calls[0] as [{ select: { participants: { select: Record<string, unknown> } } }];
    expect(args.select.participants.select.user).toEqual({ select: { isActive: true, deletedAt: true, deactivatedAt: true } });
  });

  it('la lecture des participants demande bien `messageRequestAt` — sans la colonne, la garde ne peut pas tomber', async () => {
    const prisma = makeEditPrisma();
    await reconcileEditedMentions({
      quote: NO_SEALED_QUOTE,
      prisma, mentionService: makeMentionService(), notificationService: makeNotifier(),
      message: MESSAGE, content: 'salut @alice', editorUserId: 'u-sender',
    });

    const [args] = prisma.conversation.findUnique.mock.calls[0] as [{ select: { participants: { select: Record<string, boolean> } } }];
    expect(args.select.participants.select).toMatchObject({ userId: true, messageRequestAt: true });
  });

  it('une mention ajoutée en ÉDITANT un message éphémère hérite de son échéance', async () => {
    const prisma = makeEditPrisma();
    const notificationService = makeNotifier();
    const expiresAt = new Date('2026-08-10T12:00:00Z');
    // Le double dit la MÊME chose que le paramètre : depuis le cycle 123 bis,
    // la protection se relit en base, et un harnais où le paramètre annonce un
    // éphémère pendant que la ligne dit « ordinaire » atteste un message qui
    // n'existe pas.
    prisma.message.findUnique.mockResolvedValue({
      messageType: 'text', isEncrypted: false, isViewOnce: false,
      isBlurred: false, effectFlags: 0, expiresAt,
      createdAt: new Date('2026-08-09T12:00:00Z'),
    });

    await reconcileEditedMentions({
      quote: NO_SEALED_QUOTE,
      prisma, mentionService: makeMentionService(), notificationService,
      message: { ...MESSAGE, expiresAt }, content: 'salut @alice', editorUserId: 'u-sender',
    });

    expect(notificationService.createMentionNotificationsBatch).toHaveBeenCalledWith(
      ['u-alice'],
      expect.objectContaining({ messageExpiresAt: expiresAt }),
      expect.anything()
    );
  });

  /**
   * Cycle 123 bis — le contenu ÉDITÉ d'un message PROTÉGÉ ne part pas vers un
   * ENTRANT. Ce sont des TIERS, et l'éventail d'ENVOI masque exactement ce
   * texte : éditer un message à vue unique pour y nommer quelqu'un lui poussait
   * le texte en clair sur son écran verrouillé.
   */
  it('ne pousse pas le texte d\u2019un message PROT\u00c9G\u00c9 \u00e0 l\u2019entrant', async () => {
    const prisma = makeEditPrisma();
    const notificationService = makeNotifier();
    prisma.message.findUnique.mockResolvedValue({
      messageType: 'text', isEncrypted: false, isViewOnce: true,
      isBlurred: false, effectFlags: 0, expiresAt: null,
      createdAt: new Date('2026-08-24T10:00:00Z'),
    });

    await reconcileEditedMentions({
      quote: NO_SEALED_QUOTE,
      prisma, mentionService: makeMentionService(), notificationService,
      message: MESSAGE, content: 'salut @alice, le code est 4242', editorUserId: 'u-sender',
    });

    const commonData = notificationService.createMentionNotificationsBatch.mock.calls[0][1];
    expect(commonData.messageContent).not.toContain('4242');
    // Le masque du TEXTE ne suffit pas : sans base déclarée, le Prisme
    // réinjecterait la TRADUCTION du même secret dans le corps servi.
    expect(commonData.previewBasis).toEqual({ kind: 'protected-placeholder' });
  });

  it('#26042 — qui a masqué le message, ou un masque illisible : aucune mention ne sonne', async () => {
    for (const findMany of [jest.fn<any>().mockResolvedValue([{ userId: 'u-alice' }]), jest.fn<any>().mockRejectedValue(new Error('mongo down'))]) {
      const prisma = makeEditPrisma({ userMessageDeletion: { findMany } });
      prisma.participant.findMany.mockResolvedValue([
        { id: 'p-alice', userId: 'u-alice', isActive: true, joinedAt: new Date(0), user: null },
        { id: 'p-sender', userId: 'u-sender', isActive: true, joinedAt: new Date(0), user: null },
      ]);
      const notificationService = makeNotifier();
      await reconcileEditedMentions({
        quote: NO_SEALED_QUOTE,
        prisma, mentionService: makeMentionService(), notificationService,
        message: MESSAGE, content: 'salut @alice', editorUserId: 'u-sender',
      });
      expect(notificationService.createMentionNotificationsBatch.mock.calls.flatMap((call: any) => call[0])).toEqual([]);
    }
  });

  it('fail-CLOSED \u2014 une relecture de protection qui L\u00c8VE masque quand m\u00eame', async () => {
    const prisma = makeEditPrisma();
    const notificationService = makeNotifier();
    prisma.message.findUnique.mockRejectedValue(new Error('mongo down'));

    await reconcileEditedMentions({
      quote: NO_SEALED_QUOTE,
      prisma, mentionService: makeMentionService(), notificationService,
      message: MESSAGE, content: 'salut @alice, le code est 4242', editorUserId: 'u-sender',
    });

    const commonData = notificationService.createMentionNotificationsBatch.mock.calls[0][1];
    expect(commonData.messageContent).not.toContain('4242');
  });

  // Dix corrections de frappe ne valent pas dix pushes à quelqu'un déjà nommé
  // au premier envoi.
  it('ne notifie personne quand le mentionné était DÉJÀ mentionné', async () => {
    const prisma = makeEditPrisma({
      mention: {
        findMany: jest.fn<any>().mockResolvedValue([{ mentionedUserId: 'u-alice' }]),
        deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
      },
    });
    const notificationService = makeNotifier();

    const result = await reconcileEditedMentions({
      quote: NO_SEALED_QUOTE,
      prisma, mentionService: makeMentionService(), notificationService,
      message: MESSAGE, content: 'salut @alice corrigé', editorUserId: 'u-sender',
    });

    expect(result.newlyMentionedUserIds).toEqual([]);
    expect(notificationService.createMentionNotificationsBatch).not.toHaveBeenCalled();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.conversation.findUnique).not.toHaveBeenCalled();
  });

  // Une réconciliation qui s'abstient n'a établi AUCUN entrant : notifier
  // quiconque à partir de là serait inventer.
  it('ne notifie personne quand rien n’a pu être établi', async () => {
    const prisma = makeEditPrisma();
    const notificationService = makeNotifier();

    const result = await reconcileEditedMentions({
      quote: NO_SEALED_QUOTE,
      prisma, mentionService: null, notificationService,
      message: MESSAGE, content: 'salut @alice', editorUserId: 'u-sender',
    });

    expect(result.reconciled).toBe(false);
    expect(notificationService.createMentionNotificationsBatch).not.toHaveBeenCalled();
  });

  // Le push est APRÈS l'écriture, et son échec ne la défait pas : `reconciled`
  // continue de décrire la base, qui a bel et bien été réconciliée.
  it('garde la réconciliation acquise quand la notification échoue', async () => {
    const prisma = makeEditPrisma();
    const notificationService = {
      createMentionNotificationsBatch: jest.fn<any>().mockRejectedValue(new Error('push down')),
    } as any;
    const onError = jest.fn();

    const result = await reconcileEditedMentions({
      quote: NO_SEALED_QUOTE,
      prisma, mentionService: makeMentionService(), notificationService,
      message: MESSAGE, content: 'salut @alice', editorUserId: 'u-sender', onError,
    });

    expect(result.reconciled).toBe(true);
    expect(result.validatedUsernames).toEqual(['alice']);
    expect(prisma.message.update).toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(expect.any(Error));
  });

  it('réconcilie sans service de notifications câblé', async () => {
    const prisma = makeEditPrisma();

    const result = await reconcileEditedMentions({
      quote: NO_SEALED_QUOTE,
      prisma, mentionService: makeMentionService(), notificationService: null,
      message: MESSAGE, content: 'salut @alice', editorUserId: 'u-sender',
    });

    expect(result.reconciled).toBe(true);
    expect(prisma.message.update).toHaveBeenCalled();
  });
});
