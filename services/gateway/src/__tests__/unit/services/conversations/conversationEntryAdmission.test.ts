/**
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  resolveConversationEntry,
  REJOIN_PARTICIPANT_STATE,
  REJOIN_DEPARTURE_COLUMNS,
  type ConversationEntryReader,
} from '../../../../services/conversations/conversationEntryAdmission';

const CONV_ID = '507f1f77bcf86cd799439011';
const USER_ID = '507f1f77bcf86cd799439022';

/**
 * Le conteneur vivant, énoncé plutôt que sous-entendu : chaque cas ci-dessous
 * dit dans QUELLE conversation il se place, et les décisions qu'ils décrivent
 * ne valent que dans celle-là.
 */
const OPEN_CONVERSATION = { isActive: true, closedAt: null };

type Row = {
  id: string;
  isActive?: boolean | null;
  bannedAt?: Date | null;
  joinedAt?: Date | null;
  leftAt?: Date | null;
  deletedForMe?: Date | null;
  role?: string;
  type?: string;
  displayName?: string;
  avatar?: string | null;
  language?: string;
  permissions?: Record<string, boolean>;
  shareLinkId?: string | null;
  historyVisibleFrom?: Date | null;
  anonymousSession?: { shareLinkId?: string | null } | null;
  messageRequestAt?: Date | null;
  messageRequestRisk?: number | null;
  messageRequestFromId?: string | null;
};

/** #20951 — ce que la ligne portait AVANT qu'une porte ne la rallume, colonnes nullables à `null` quand la ligne héritée ne les porte pas. */
const NULL_DEPARTURE = {
  leftAt: null,
  deletedForMe: null,
  avatar: null,
  shareLinkId: null,
  historyVisibleFrom: null,
  messageRequestAt: null,
  messageRequestRisk: null,
  messageRequestFromId: null,
};

function readerOf(rows: Row[], links: Record<string, { allowViewHistory: boolean } | null> = {}): ConversationEntryReader & { calls: unknown[]; linkReads: unknown[] } {
  const calls: unknown[] = [];
  const linkReads: unknown[] = [];
  return {
    calls,
    linkReads,
    conversationShareLink: {
      findUnique: jest.fn(async (args: { where: { id: string } }) => {
        linkReads.push(args);
        return links[args.where.id] ?? null;
      }) as NonNullable<ConversationEntryReader['conversationShareLink']>['findUnique'],
    },
    participant: {
      findMany: jest.fn(async (args: unknown) => {
        calls.push(args);
        return rows;
      }) as ConversationEntryReader['participant']['findMany'],
    },
  };
}

const activeRow = (id: string): Row => ({ id, isActive: true, bannedAt: null, joinedAt: new Date('2026-01-01') });
const departedRow = (id: string, joinedAt = new Date('2026-01-01')): Row => ({
  id,
  isActive: false,
  bannedAt: null,
  joinedAt,
});
const bannedRow = (id: string): Row => ({
  id,
  isActive: false,
  bannedAt: new Date('2026-02-01'),
  joinedAt: new Date('2026-01-01'),
});

describe('resolveConversationEntry', () => {
  it('rend `create` quand la paire (conversation, utilisateur) n\'a aucune ligne', async () => {
    const decision = await resolveConversationEntry({
      prisma: readerOf([]),
      conversationId: CONV_ID,
      userId: USER_ID,
      conversation: OPEN_CONVERSATION,
    });

    expect(decision).toEqual({ outcome: 'create' });
  });

  it('n\'expose aucun participantId sur `create` — il n\'y a rien à désigner', async () => {
    const decision = await resolveConversationEntry({
      prisma: readerOf([]),
      conversationId: CONV_ID,
      userId: USER_ID,
      conversation: OPEN_CONVERSATION,
    });

    expect(decision.participantId).toBeUndefined();
  });

  it('rend `already-member` quand une ligne active existe', async () => {
    const decision = await resolveConversationEntry({
      prisma: readerOf([activeRow('p-active')]),
      conversationId: CONV_ID,
      userId: USER_ID,
      conversation: OPEN_CONVERSATION,
    });

    expect(decision).toEqual({ outcome: 'already-member', participantId: 'p-active' });
  });

  it('rend `rejoin` sur la ligne laissée par un départ, plutôt que de la dupliquer', async () => {
    const decision = await resolveConversationEntry({
      prisma: readerOf([departedRow('p-left')]),
      conversationId: CONV_ID,
      userId: USER_ID,
      conversation: OPEN_CONVERSATION,
    });

    expect(decision).toMatchObject({ outcome: 'rejoin', participantId: 'p-left' });
  });

  it('rend `banned` — un bannissement laisse `isActive: false`, donc il se lit sur `bannedAt` et non sur l\'activité', async () => {
    const decision = await resolveConversationEntry({
      prisma: readerOf([bannedRow('p-banned')]),
      conversationId: CONV_ID,
      userId: USER_ID,
      conversation: OPEN_CONVERSATION,
    });

    expect(decision).toEqual({ outcome: 'banned', participantId: 'p-banned' });
  });

  it('fait primer le bannissement sur une ligne active en double — l\'ordre rendu par la base ne décide pas', async () => {
    const decision = await resolveConversationEntry({
      prisma: readerOf([activeRow('p-active'), bannedRow('p-banned')]),
      conversationId: CONV_ID,
      userId: USER_ID,
      conversation: OPEN_CONVERSATION,
    });

    expect(decision).toEqual({ outcome: 'banned', participantId: 'p-banned' });
  });

  it('fait primer l\'appartenance active sur une ligne inactive en double', async () => {
    const decision = await resolveConversationEntry({
      prisma: readerOf([departedRow('p-left'), activeRow('p-active')]),
      conversationId: CONV_ID,
      userId: USER_ID,
      conversation: OPEN_CONVERSATION,
    });

    expect(decision).toEqual({ outcome: 'already-member', participantId: 'p-active' });
  });

  it('réintègre la ligne la plus récemment rejointe quand le défaut historique en a laissé plusieurs', async () => {
    const decision = await resolveConversationEntry({
      prisma: readerOf([
        departedRow('p-old', new Date('2025-05-01')),
        departedRow('p-recent', new Date('2026-03-01')),
      ]),
      conversationId: CONV_ID,
      userId: USER_ID,
      conversation: OPEN_CONVERSATION,
    });

    expect(decision).toMatchObject({ outcome: 'rejoin', participantId: 'p-recent' });
  });

  it('tolère un `joinedAt` absent sans perdre la ligne datée', async () => {
    const decision = await resolveConversationEntry({
      prisma: readerOf([
        { id: 'p-undated', isActive: false, bannedAt: null },
        departedRow('p-dated', new Date('2026-03-01')),
      ]),
      conversationId: CONV_ID,
      userId: USER_ID,
      conversation: OPEN_CONVERSATION,
    });

    expect(decision).toMatchObject({ outcome: 'rejoin', participantId: 'p-dated' });
  });

  it('retient la première ligne quand aucune n\'est datée', async () => {
    const decision = await resolveConversationEntry({
      prisma: readerOf([
        { id: 'p-first', isActive: false, bannedAt: null },
        { id: 'p-second', isActive: false, bannedAt: null },
      ]),
      conversationId: CONV_ID,
      userId: USER_ID,
      conversation: OPEN_CONVERSATION,
    });

    expect(decision).toMatchObject({ outcome: 'rejoin', participantId: 'p-first' });
  });

  it('interroge la paire SANS filtrer sur `isActive` — c\'est l\'état lu qui décide, pas le `where`', async () => {
    const reader = readerOf([]);
    await resolveConversationEntry({ prisma: reader, conversationId: CONV_ID, userId: USER_ID, conversation: OPEN_CONVERSATION });

    expect(reader.calls).toHaveLength(1);
    expect(reader.calls[0]).toEqual({
      where: { conversationId: CONV_ID, userId: USER_ID },
      select: { id: true, isActive: true, bannedAt: true, joinedAt: true, ...REJOIN_DEPARTURE_COLUMNS, anonymousSession: { select: { shareLinkId: true } } },
    });
  });

  it('#20933 — rend l\'état de départ de la ligne à réintégrer, pour qu\'un démenti la rende telle qu\'elle était', async () => {
    const leftAt = new Date('2026-04-01');
    const deletedForMe = new Date('2026-04-02');
    const decision = await resolveConversationEntry({
      prisma: readerOf([
        { ...departedRow('p-old', new Date('2025-05-01')), leftAt: new Date('2025-06-01'), deletedForMe: null },
        { ...departedRow('p-recent', new Date('2026-03-01')), leftAt, deletedForMe },
      ]),
      conversationId: CONV_ID,
      userId: USER_ID,
      conversation: OPEN_CONVERSATION,
    });

    expect(decision).toEqual({ outcome: 'rejoin', participantId: 'p-recent', departure: { ...NULL_DEPARTURE, leftAt, deletedForMe } });
  });

  it('#20933 — une ligne héritée sans colonnes de départ rend un départ nul, jamais `undefined`', async () => {
    const decision = await resolveConversationEntry({
      prisma: readerOf([{ id: 'p-legacy', isActive: false, bannedAt: null }]),
      conversationId: CONV_ID,
      userId: USER_ID,
      conversation: OPEN_CONVERSATION,
    });

    expect(decision.departure).toEqual(NULL_DEPARTURE);
  });

  it('#20951 — le départ est un instantané du rang, des droits, de la borne d’historique, du lien et de la demande de la ligne', async () => {
    const before = {
      role: 'admin',
      type: 'user',
      displayName: 'Bob d’avant',
      avatar: 'https://cdn/bob.png',
      language: 'es',
      permissions: { canSendMessages: true, canSendFiles: false, canSendImages: true, canSendVideos: false, canSendAudios: true, canSendLocations: false, canSendLinks: false, canViewHistory: false },
      shareLinkId: '507f1f77bcf86cd7994390aa',
      historyVisibleFrom: new Date('2026-02-10'),
      messageRequestAt: new Date('2026-02-11'),
      messageRequestRisk: 2,
      messageRequestFromId: '507f1f77bcf86cd7994390bb',
      leftAt: new Date('2026-03-01'),
      deletedForMe: new Date('2026-03-02'),
    };
    const decision = await resolveConversationEntry({
      prisma: readerOf([{ ...departedRow('p-bob'), ...before }]),
      conversationId: CONV_ID,
      userId: USER_ID,
      conversation: OPEN_CONVERSATION,
    });

    expect(decision.departure).toEqual(before);
  });

  const legacyRights = (shareLinkId: string | null) => resolveConversationEntry({
    prisma: readerOf([{ ...departedRow('p-legacy'), shareLinkId, permissions: { canSendFiles: true } }]),
    conversationId: CONV_ID,
    userId: USER_ID,
    conversation: OPEN_CONVERSATION,
  }).then((decision) => decision.departure?.permissions);

  it('#20951 — un droit d’émission absent d’une ligne héritée est rendu `false` explicite, jamais laissé au défaut du schéma', async () => {
    expect(await legacyRights(null)).toEqual({
      canSendMessages: false, canSendFiles: true, canSendImages: false, canSendVideos: false,
      canSendAudios: false, canSendLocations: false, canSendLinks: false, canViewHistory: true,
    });
  });

  it('#20951 — `canViewHistory` absent d’une ligne entrée par un lien INTROUVABLE se fige FERMÉ', async () => {
    expect((await legacyRights('507f1f77bcf86cd7994390aa'))?.canViewHistory).toBe(false);
  });

  const LINK = '507f1f77bcf86cd7994390aa';
  const legacyLinkRights = (row: Partial<Row>, links: Record<string, { allowViewHistory: boolean } | null>) => {
    const reader = readerOf([{ ...departedRow('p-legacy'), permissions: { canSendFiles: true }, ...row }], links);
    return resolveConversationEntry({ prisma: reader, conversationId: CONV_ID, userId: USER_ID, conversation: OPEN_CONVERSATION })
      .then((decision) => ({ canViewHistory: decision.departure?.permissions?.canViewHistory, linkReads: reader.linkReads }));
  };

  it('#20993 — `canViewHistory` absent d’une ligne entrée par un lien qui ACCORDE l’historique se fige OUVERT : le lien décidait', async () => {
    const { canViewHistory, linkReads } = await legacyLinkRights({ shareLinkId: LINK }, { [LINK]: { allowViewHistory: true } });
    expect(canViewHistory).toBe(true);
    expect(linkReads).toEqual([{ where: { id: LINK }, select: { allowViewHistory: true } }]);
  });

  it('#20993 — un lien qui ferme l’historique le fige fermé', async () => {
    expect((await legacyLinkRights({ shareLinkId: LINK }, { [LINK]: { allowViewHistory: false } })).canViewHistory).toBe(false);
  });

  it('#20993 — le lien se lit par `guestShareLinkId()` : la copie embarquée d’une ligne migrée compte', async () => {
    const { canViewHistory, linkReads } = await legacyLinkRights({ shareLinkId: null, anonymousSession: { shareLinkId: LINK } }, { [LINK]: { allowViewHistory: true } });
    expect(canViewHistory).toBe(true);
    expect(linkReads).toHaveLength(1);
  });

  it('#20993 — un identifiant de lien malformé se lit introuvable (fermé), jamais en panne', async () => {
    const { canViewHistory, linkReads } = await legacyLinkRights({ shareLinkId: null, anonymousSession: { shareLinkId: 'pas-un-objectid' } }, {});
    expect(canViewHistory).toBe(false);
    expect(linkReads).toEqual([]);
  });

  it('#20993 — un droit d’historique FIGÉ ne lit aucun lien', async () => {
    const { canViewHistory, linkReads } = await legacyLinkRights({ shareLinkId: LINK, permissions: { canViewHistory: false } }, { [LINK]: { allowViewHistory: true } });
    expect(canViewHistory).toBe(false);
    expect(linkReads).toEqual([]);
  });

  it('#20951 — l’instantané couvre chaque colonne qu’une réintégration efface, hors `isActive`', () => {
    const cleared = Object.keys(REJOIN_PARTICIPANT_STATE).filter((key) => key !== 'isActive');
    expect(cleared.filter((key) => !(key in REJOIN_DEPARTURE_COLUMNS))).toEqual([]);
  });

  /**
   * Relève les clés que chaque porte ÉCRIT dans son objet d'arrivée, dans son source : un champ ajouté demain
   * à l'une d'elles fait rougir ce témoin tant que l'instantané ne le rend pas. Les clés étalées
   * (`...requestRecipientFields`) sont couvertes par le témoin de `REJOIN_PARTICIPANT_STATE`.
   */
  // `POST …/invite` n'écrit plus de ligne à elle : depuis #4557 elle fait entrer par `admitConversationMember`,
  // donc par `addedMemberFields` — un témoin plus bas tient qu'elle ne redevient pas une troisième écriture.
  const DOORS: ReadonlyArray<readonly [string, string]> = [
    ['services/conversations/memberAdmission.ts', 'addedMemberFields'],
    ['routes/conversations/link-admission-registered.ts', 'linkMemberFields'],
  ];
  const writtenKeys = ([file, name]: readonly [string, string]): string[] => {
    const source = readFileSync(join(__dirname, '../../../..', file), 'utf8');
    const start = source.indexOf(`const ${name} = {`);
    if (start < 0) throw new Error(`${name} introuvable dans ${file}`);
    const lines = source.slice(source.lastIndexOf('\n', start) + 1).split('\n');
    const indent = /^(\s*)/.exec(lines[0])?.[1] ?? '';
    const end = lines.findIndex((line, index) => index > 0 && line.startsWith(`${indent}}`));
    const field = new RegExp(`^${indent}\\s\\s([A-Za-z]+):`);
    return lines.slice(1, end).flatMap((line) => field.exec(line)?.[1] ?? []);
  };

  it('#20951 — l’instantané couvre chaque colonne que les portes réécrivent pour un nouvel arrivant', () => {
    const keys = DOORS.map((door) => [door[1], writtenKeys(door)] as const);
    expect(keys.every(([, written]) => written.includes('role') && written.includes('permissions'))).toBe(true);
    expect(keys.map(([door, written]) => [door, written.filter((key) => !(key in REJOIN_DEPARTURE_COLUMNS))])).toEqual(
      DOORS.map(([, door]) => [door, []]),
    );
  });

  it('#4557 — la porte d’invitation n’écrit aucune ligne de participant elle-même : elle passe par l’admission partagée', () => {
    const source = readFileSync(join(__dirname, '../../../..', 'routes/conversations/sharing-invite.ts'), 'utf8');

    expect({
      admits: source.includes('admitConversationMember('),
      writes: /participant\.(create|update|upsert)\(/.test(source),
    }).toEqual({ admits: true, writes: false });
  });

  it('#20933 — aucun état de départ sur `create`, `already-member` ni `banned`', async () => {
    const outcomes = await Promise.all([[], [activeRow('p-a')], [bannedRow('p-b')]].map((rows) => resolveConversationEntry({
      prisma: readerOf(rows), conversationId: CONV_ID, userId: USER_ID, conversation: OPEN_CONVERSATION,
    })));

    expect(outcomes.map((d) => d.departure)).toEqual([undefined, undefined, undefined]);
  });

  it('laisse remonter l\'échec de lecture — une base illisible ne doit pas produire un `create` qui doublerait la ligne', async () => {
    const reader: ConversationEntryReader = {
      participant: {
        findMany: jest.fn(async () => {
          throw new Error('mongo down');
        }) as unknown as ConversationEntryReader['participant']['findMany'],
      },
    };

    await expect(
      resolveConversationEntry({ prisma: reader, conversationId: CONV_ID, userId: USER_ID, conversation: OPEN_CONVERSATION })
    ).rejects.toThrow('mongo down');
  });
});

describe("resolveConversationEntry — l'état du conteneur", () => {
  it('refuse l\'entrée dans une conversation fermée par les écrivains actuels (`closedAt` posé)', async () => {
    const decision = await resolveConversationEntry({
      prisma: readerOf([]),
      conversationId: CONV_ID,
      userId: USER_ID,
      conversation: { isActive: false, closedAt: new Date('2026-03-01') },
    });

    expect(decision).toEqual({ outcome: 'closed' });
  });

  it('refuse aussi sur `isActive: false` SEUL — les lignes fermées par l\'ancien `leave.ts` n\'ont pas de `closedAt`, et rien ne les rétro-remplit', async () => {
    const decision = await resolveConversationEntry({
      prisma: readerOf([]),
      conversationId: CONV_ID,
      userId: USER_ID,
      conversation: { isActive: false, closedAt: null },
    });

    expect(decision).toEqual({ outcome: 'closed' });
  });

  it('refuse sur `closedAt` SEUL — la seconde colonne n\'est pas de la ceinture, elle décide quand la première ment', async () => {
    const decision = await resolveConversationEntry({
      prisma: readerOf([]),
      conversationId: CONV_ID,
      userId: USER_ID,
      conversation: { isActive: true, closedAt: new Date('2026-03-01') },
    });

    expect(decision).toEqual({ outcome: 'closed' });
  });

  it('ne peut RENDRE aucune décision d\'écriture sur un fil terminé — ni `create`, ni `rejoin`, ni `already-member`', async () => {
    const outcomes = await Promise.all(
      [[], [activeRow('p1')], [departedRow('p1')], [bannedRow('p1')]].map((rows) =>
        resolveConversationEntry({
          prisma: readerOf(rows),
          conversationId: CONV_ID,
          userId: USER_ID,
          conversation: { isActive: false, closedAt: new Date('2026-03-01') },
        }).then((d) => d.outcome)
      )
    );

    expect(outcomes).toEqual(['closed', 'closed', 'closed', 'closed']);
  });

  it('ne lit AUCUNE ligne `Participant` sur un fil terminé — la question « que faire de la ligne déjà là » ne se pose pas', async () => {
    const reader = readerOf([departedRow('p1')]);

    await resolveConversationEntry({
      prisma: reader,
      conversationId: CONV_ID,
      userId: USER_ID,
      conversation: { isActive: false, closedAt: new Date('2026-03-01') },
    });

    expect(reader.calls).toHaveLength(0);
  });

  it('reste permissif quand l\'appelant n\'a pas trouvé la conversation — c\'est son 404 à lui, pas un refus d\'entrée', async () => {
    const decision = await resolveConversationEntry({
      prisma: readerOf([]),
      conversationId: CONV_ID,
      userId: USER_ID,
      conversation: null,
    });

    expect(decision).toEqual({ outcome: 'create' });
  });

  it('CONTRE-ÉPREUVE — un conteneur vivant laisse les quatre décisions intactes', async () => {
    const outcomes = await Promise.all(
      [[], [activeRow('p1')], [departedRow('p1')], [bannedRow('p1')]].map((rows) =>
        resolveConversationEntry({
          prisma: readerOf(rows),
          conversationId: CONV_ID,
          userId: USER_ID,
          conversation: OPEN_CONVERSATION,
        }).then((d) => d.outcome)
      )
    );

    expect(outcomes).toEqual(['create', 'already-member', 'rejoin', 'banned']);
  });
});

describe('REJOIN_PARTICIPANT_STATE', () => {
  /**
   * `historyVisibleFrom` a rejoint la remise à zéro : c'est un octroi (ou une
   * restriction) accordé à UNE arrivée, et il PRIME sur tout sauf le rang admin
   * (rang 2 du plancher, avant le droit figé et avant le lien). Le laisser
   * survivre à un départ faisait qu'un membre exclu puis ré-ajouté rentrait avec
   * la borne d'une venue périmée, que ni son nouveau rôle ni son nouveau lien ne
   * pouvaient corriger — le rang 2 les court-circuite tous les deux.
   */
  /**
   * `deletedForMe` a rejoint la remise à zéro au cycle 148 (#17072), et ce
   * `toEqual` est exactement ce qui l'a rendue visible : **une égalité sur
   * l'objet ENTIER affirme autant sur ce qu'elle GARDE que sur ce qu'elle
   * ADMET**, et sa seconde moitié se relisait comme le reste de la phrase. La
   * constante effaçait DEUX des trois colonnes de départ que le flux de
   * tombstones lit ensemble, et ce témoin gelait la troisième absence.
   *
   * `bannedAt` n'y est PAS, et ne doit pas y être : une rentrée ne débannit
   * personne. Le verdict des trois colonnes — effacée, effacée, jamais — vit
   * dans `__tests__/unit/rejoin-clears-departure-columns.test.ts`, qui les
   * relève dans le source du flux plutôt que de les recopier ici.
   */
  it('rouvre l\'appartenance, efface les DEUX colonnes de départ qu\'une rentrée peut effacer ET l\'octroi d\'historique — `joinedAt` reste celui de la première venue', () => {
    expect(REJOIN_PARTICIPANT_STATE).toEqual({
      isActive: true,
      leftAt: null,
      deletedForMe: null,
      historyVisibleFrom: null,
      messageRequestAt: null,
      messageRequestRisk: null,
      messageRequestFromId: null,
    });
  });
});
