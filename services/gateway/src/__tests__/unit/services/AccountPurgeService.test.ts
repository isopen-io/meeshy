/**
 * Unit tests for AccountPurgeService (#3632, #5691).
 *
 * Covers the ISOLATED tables purged when an account-deletion grace
 * period expires (sessions, voice profile, share links created by the
 * account; the address book and notifications live in
 * `AccountPurgeAddressBook.test.ts`, #8284) and the identity anonymization of the `User` row (#5691).
 * Messages/media anonymization are explicitly out of scope for this module —
 * see its doc-comment (#5689, #5690).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { purgeAccountIsolatedData, anonymizeUserIdentity } from '../../../services/AccountPurgeService';
import { GAME_PURGED_MODELS } from '../../../services/game/GamePurge';
import { ACCOUNT_SCOPED_MODELS } from '../../../services/accountScopedErasure';
import { accountReaderKeyOf } from '../../../services/posts/readerKey';
import { sharedTranslationRow, sharedTranslationTable } from '../../helpers/shared-translation-table';
import { fakeFileStore, fakePackDb } from './pack-privacy.fakes';
import { matchesMongoWhere } from '../../helpers/mongo-where';
import { relationStore } from '../../helpers/user-relation-store';
import { niveauEffectifUniforme } from '../../../services/friendship';

jest.mock('../../../utils/password-hash', () => ({
  hashPassword: jest.fn(async () => '$2b$12$hash-de-test'),
}));

const USER_ID = '507f1f77bcf86cd799439011';

function fakePrisma(overrides: Record<string, any> = {}) {
  return {
    userSession: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    // Les jetons push (#18910) : un compte dont aucun appareil ne s'est inscrit.
    pushToken: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    userVoiceModel: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    userRelation: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    pairInteractionDay: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    relationFeatureSetting: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    bloodLocationPoint: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    bloodLocationConsultation: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    friendRequest: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    friendSuggestion: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    contactAlias: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    // Les adresses d'amis d'un réseau tiers (#17117) : aucune conversation externe ouverte.
    externalConversationPeer: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    // Les adresses de fiche (#18863) : un compte qui n'en a publié aucune.
    profileAddress: { findMany: jest.fn<any>().mockResolvedValue([]), deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    trackingLink: { findMany: jest.fn<any>().mockResolvedValue([]), deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    trackingLinkClick: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    // Les albums « à la une » (#19394) : un compte qui n'en a composé aucun.
    storyHighlight: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    communityJoinRequest: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    translationRequest: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    kernelVault: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    kernelSession: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    kernelDestroyToken: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    kernelErasureNotice: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    // Ce que seul le compte lit (#4225) : préférences, jetons, marques personnelles, paliers.
    ...Object.fromEntries(ACCOUNT_SCOPED_MODELS.map((model) => [model, { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) }])),
    // Les visites de son lien de profil (#19206) : aucune.
    profileLinkVisitDay: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    // Ses invitations par e-mail (#19207) : aucune.
    emailInvitation: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    // L'annuaire E2EE (#12543) : un compte qui n'a jamais enrôlé d'appareil chiffré.
    ...Object.fromEntries(['e2EEDevice', 'e2EEOneTimePreKey', 'messageEnvelope', 'e2EERevokedIdentity', 'e2EEBindingProof', 'e2EEDeviceVerificationMessage'].map((model) =>
      [model, { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) }])),
    conversationShareLink: shareLinkTable([]),
    notification: {
      findRaw: jest.fn<any>().mockResolvedValue([]),
      findMany: jest.fn<any>().mockResolvedValue([]),
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    userContact: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    contactJoinNotice: {
      findMany: jest.fn<any>().mockResolvedValue([]),
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    // Les traductions partagées (#9899) : un compte sans participant.
    participant: { findMany: jest.fn<any>().mockResolvedValue([]) },
    sharedTranslation: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    // La télémétrie d'appel (#11277) : un compte qui n'a jamais appelé.
    callParticipant: { updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    // Le jeu (#9384) : des collections vides, comme un compte qui n'a jamais joué.
    ...Object.fromEntries(
      [...GAME_PURGED_MODELS, 'gameDuo', 'leagueGroupWeek', 'affiliateVisitSession', 'mythicSeat', 'mythicEdition'].map((model) => [model, { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }), updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }), findMany: jest.fn<any>().mockResolvedValue([]), findUnique: jest.fn<any>().mockResolvedValue(null), count: jest.fn<any>().mockResolvedValue(0) }]),
    ),
    user: { updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }) },
    // La télémétrie de lecture (#10499, O6) : un compte qui n'a rien lu.
    ...Object.fromEntries(['postImpression', 'postEngagement', 'postView', 'contentEvent'].map((model) =>
      [model, { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) }])),
    // Les packs (#10151) : aucun choix, aucune bibliothèque, aucune proposition.
    ...packTables(fakePackDb({})),
    ...overrides,
  } as any;
}

const LINK_A = '507f1f77bcf86cd7994390a1';
const LINK_B = '507f1f77bcf86cd7994390a2';
const LINK_C = '507f1f77bcf86cd7994390a3';

type ShareLinkRow = { id: string; createdBy: string; isActive?: boolean; guestRevocationPendingAt?: Date | null };

/** Une table de liens en mémoire : la purge se lit sur les lignes qui RESTENT. */
function shareLinkTable(initial: ShareLinkRow[]) {
  const table = {
    rows: [...initial],
    findMany: jest.fn<any>(async ({ where }: { where: { createdBy: string } }) =>
      table.rows.filter((row) => row.createdBy === where.createdBy)
    ),
    updateMany: jest.fn<any>(async ({ where, data }: { where: { id: { in: string[] } }; data: Partial<ShareLinkRow> }) => {
      const touched = table.rows.filter((row) => where.id.in.includes(row.id));
      touched.forEach((row) => Object.assign(row, data));
      return { count: touched.length };
    }),
    deleteMany: jest.fn<any>(async ({ where }: { where: { id: { in: string[] } } }) => {
      const before = table.rows.length;
      table.rows = table.rows.filter((row) => !where.id.in.includes(row.id));
      return { count: before - table.rows.length };
    }),
  };
  return table;
}

function packTables(db: ReturnType<typeof fakePackDb>) {
  const { userStickerPack, userSticker, stickerPack, stickerPackItem, userPackOwnership, communityAppearancePack, lensPack, lensPackAsset, partnerProfile, lensUsageDaily, userStickerCitation } = db;
  return { userStickerPack, userSticker, stickerPack, stickerPackItem, userPackOwnership, communityAppearancePack, lensPack, lensPackAsset, partnerProfile, lensUsageDaily, userStickerCitation };
}

const NO_FILES = { packFiles: fakeFileStore([]).store };

describe('purgeAccountIsolatedData', () => {
  it('efface les jetons push du compte et eux seuls : plus aucun appareil ne reçoit les bannières de ses conversations (#18910, serveur-transport-5)', async () => {
    const OTHER_ID = '507f1f77bcf86cd799439012';
    const rows = [
      { id: 't1', userId: USER_ID, type: 'apns' },
      { id: 't2', userId: USER_ID, type: 'fcm' },
      { id: 't3', userId: OTHER_ID, type: 'fcm' },
    ];
    const pushToken = {
      deleteMany: jest.fn<any>(async ({ where }: { where: Record<string, unknown> }) => {
        const gone = rows.filter((row) => matchesMongoWhere(row, where));
        gone.forEach((row) => rows.splice(rows.indexOf(row), 1));
        return { count: gone.length };
      }),
    };

    const summary = await purgeAccountIsolatedData(fakePrisma({ pushToken }), USER_ID, NO_FILES);

    expect(rows.map((row) => row.id)).toEqual(['t3']);
    expect(summary.pushTokensDeleted).toBe(2);
  });

  it('efface la télémétrie et la note de chacun de ses appels, sur tous ses participants, sans supprimer les lignes (#11277)', async () => {
    const prisma = fakePrisma({
      participant: { findMany: jest.fn<any>().mockResolvedValue([{ id: 'p1' }, { id: 'p2' }]) },
      callParticipant: { updateMany: jest.fn<any>().mockResolvedValue({ count: 4 }) },
    });
    const summary = await purgeAccountIsolatedData(prisma, USER_ID, NO_FILES);
    expect(prisma.callParticipant.updateMany).toHaveBeenCalledWith({
      where: { participantId: { in: ['p1', 'p2'] } },
      data: { analytics: null, feedback: null },
    });
    expect(summary.callTelemetryErased).toBe(4);
  });

  it('deletes every UserSession row for the account', async () => {
    const prisma = fakePrisma({ userSession: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 3 }) } });
    const summary = await purgeAccountIsolatedData(prisma, USER_ID, NO_FILES);
    expect(prisma.userSession.deleteMany).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    expect(summary.sessionsDeleted).toBe(3);
  });

  it("efface ses appareils chiffrés, leurs pré-clés, les enveloppes qui lui sont adressées (#12543) ou qu'il a émises (#12544), ses messages de comparaison (#19156) et la trace de ses preuves de liaison (#12933)", async () => {
    const prisma = fakePrisma({
      e2EEDevice: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 2 }) },
      e2EEOneTimePreKey: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 150 }) },
      messageEnvelope: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 4 }) },
      e2EERevokedIdentity: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 1 }) },
      e2EEBindingProof: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 1 }) },
      e2EEDeviceVerificationMessage: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 3 }) },
    });
    const summary = await purgeAccountIsolatedData(prisma, USER_ID, NO_FILES);
    expect(prisma.e2EEDevice.deleteMany).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    expect(prisma.e2EEOneTimePreKey.deleteMany).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    expect(prisma.messageEnvelope.deleteMany).toHaveBeenCalledWith({ where: { OR: [{ recipientUserId: USER_ID }, { senderUserId: USER_ID }] } });
    expect(prisma.e2EERevokedIdentity.deleteMany).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    expect(prisma.e2EEBindingProof.deleteMany).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    expect(prisma.e2EEDeviceVerificationMessage.deleteMany).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    expect(summary.e2eeErased).toEqual({ devices: 2, preKeys: 150, envelopes: 4 });
  });

  it("efface le numéro des amis d'un réseau tiers qu'il avait ouverts (#17117) : ce numéro ne sert plus personne", async () => {
    const prisma = fakePrisma({ externalConversationPeer: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 2 }) } });
    const summary = await purgeAccountIsolatedData(prisma, USER_ID, NO_FILES);
    expect(prisma.externalConversationPeer.deleteMany).toHaveBeenCalledWith({ where: { openedByUserId: USER_ID } });
    expect(summary.externalPeerHandlesDeleted).toBe(2);
  });

  it("efface ses adresses de fiche (#18863), leurs liens de suivi et les clics de leurs lecteurs : aucune copie de l'URL ne survit", async () => {
    const prisma = fakePrisma({
      profileAddress: {
        findMany: jest.fn<any>().mockResolvedValue([{ trackingToken: 'tokA' }, { trackingToken: null }, { trackingToken: 'tokB' }]),
        deleteMany: jest.fn<any>().mockResolvedValue({ count: 3 }),
      },
      trackingLink: {
        findMany: jest.fn<any>().mockResolvedValue([{ id: 'tl1' }, { id: 'tl2' }]),
        deleteMany: jest.fn<any>().mockResolvedValue({ count: 2 }),
      },
      trackingLinkClick: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 5 }) },
    });
    const summary = await purgeAccountIsolatedData(prisma, USER_ID, NO_FILES);
    expect(prisma.trackingLink.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { createdBy: USER_ID, addressId: { isSet: true } },
    }));
    expect(prisma.trackingLinkClick.deleteMany).toHaveBeenCalledWith({ where: { trackingLinkId: { in: ['tl1', 'tl2'] } } });
    expect(prisma.trackingLink.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['tl1', 'tl2'] } } });
    expect(prisma.profileAddress.deleteMany).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    expect(summary.profileAddressesDeleted).toBe(3);
  });

  it('efface ses albums « à la une » (#19394) : leurs titres ne survivent pas au compte', async () => {
    const prisma = fakePrisma({ storyHighlight: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 4 }) } });
    const summary = await purgeAccountIsolatedData(prisma, USER_ID, NO_FILES);
    expect(prisma.storyHighlight.deleteMany).toHaveBeenCalledWith({ where: { ownerId: USER_ID } });
    expect(summary.storyHighlightsDeleted).toBe(4);
  });

  it("efface ses demandes d'entrée en communauté (#19429) : ni son pays ne reste servi, ni une demande ne s'accepte après lui", async () => {
    const prisma = fakePrisma({ communityJoinRequest: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 2 }) } });
    const summary = await purgeAccountIsolatedData(prisma, USER_ID, NO_FILES);
    expect(prisma.communityJoinRequest.deleteMany).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    expect(summary.communityJoinRequestsDeleted).toBe(2);
  });

  it('#26312 — retire ce que le compte a demandé à faire traduire', async () => {
    const prisma = fakePrisma({ translationRequest: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 3 }) } });
    const summary = await purgeAccountIsolatedData(prisma, USER_ID, NO_FILES);
    expect(prisma.translationRequest.deleteMany).toHaveBeenCalledWith({ where: { requesterId: USER_ID } });
    expect(summary.translationRequestsDeleted).toBe(3);
  });

  it("efface l'agrégat des visites de son lien de profil (#19206)", async () => {
    const prisma = fakePrisma({ profileLinkVisitDay: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 12 }) } });
    const summary = await purgeAccountIsolatedData(prisma, USER_ID, NO_FILES);
    expect(prisma.profileLinkVisitDay.deleteMany).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    expect(summary.profileLinkVisitDaysDeleted).toBe(12);
  });

  it("efface ses invitations par e-mail, adresses de tiers comprises (#19207)", async () => {
    const prisma = fakePrisma({ emailInvitation: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 4 }) } });
    const summary = await purgeAccountIsolatedData(prisma, USER_ID, NO_FILES);
    expect(prisma.emailInvitation.deleteMany).toHaveBeenCalledWith({ where: { senderId: USER_ID } });
    expect(summary.emailInvitationsDeleted).toBe(4);
  });

  it('deletes the UserVoiceModel row for the account', async () => {
    const prisma = fakePrisma({ userVoiceModel: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 1 }) } });
    const summary = await purgeAccountIsolatedData(prisma, USER_ID, NO_FILES);
    expect(prisma.userVoiceModel.deleteMany).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    expect(summary.voiceProfileDeleted).toBe(1);
  });

  it('efface TOUTE la télémétrie de lecture du compte — impressions, sessions de lecture, vues, événements v2 (O6)', async () => {
    const prisma = fakePrisma({
      postImpression: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 40 }) },
      postEngagement: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 7 }) },
      postView: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 5 }) },
      contentEvent: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 12 }) },
    });
    const summary = await purgeAccountIsolatedData(prisma, USER_ID, NO_FILES);

    // Les lignes sans consentement portent l'empreinte du compte (#10771, #10773) : elles partent avec lui.
    for (const model of ['postImpression', 'postEngagement']) {
      expect(prisma[model].deleteMany).toHaveBeenCalledWith({ where: { OR: [{ userId: USER_ID }, { readerKey: accountReaderKeyOf(USER_ID) }] } });
    }
    for (const model of ['postView', 'contentEvent']) {
      expect(prisma[model].deleteMany).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    }
    expect(summary.readingTelemetry).toEqual({ impressions: 40, engagements: 7, views: 5, contentEvents: 12 });
  });

  it('deletes share links CREATED by the account, not links it merely used to join', async () => {
    const links = shareLinkTable([
      { id: LINK_A, createdBy: USER_ID },
      { id: LINK_B, createdBy: USER_ID },
      { id: LINK_C, createdBy: '507f1f77bcf86cd799439012' },
    ]);
    const prisma = fakePrisma({ conversationShareLink: links });
    const summary = await purgeAccountIsolatedData(prisma, USER_ID, NO_FILES);
    expect(links.rows.map((row) => row.id)).toEqual([LINK_C]);
    expect(summary.shareLinksDeleted).toBe(2);
  });

  // #10492 — supprimer la ligne d'un lien emportait la marque d'une révocation
  // différée et laissait ses invités actifs : ils sont révoqués AVANT.
  it('révoque les invités des liens du compte avant de supprimer leurs lignes', async () => {
    const links = shareLinkTable([{ id: LINK_A, createdBy: USER_ID, guestRevocationPendingAt: new Date('2026-10-13T09:30:00Z') }]);
    const guests = [{ id: '507f1f77bcf86cd799439021', conversationId: '507f1f77bcf86cd799439031', displayName: 'Invité', isActive: true }];
    const linkCountAtRevocation: number[] = [];
    const prisma = fakePrisma({
      conversationShareLink: links,
      participant: {
        findMany: jest.fn<any>(async ({ where }: { where: Record<string, unknown> }) =>
          where.type === 'anonymous' ? guests.filter((guest) => guest.isActive === where.isActive) : []
        ),
        updateMany: jest.fn<any>(async ({ where }: { where: { id: string } }) => {
          linkCountAtRevocation.push(links.rows.length);
          const touched = guests.filter((guest) => guest.id === where.id && guest.isActive);
          touched.forEach((guest) => { guest.isActive = false; });
          return { count: touched.length };
        }),
      },
      callParticipant: { findMany: jest.fn<any>().mockResolvedValue([]) },
    });

    await purgeAccountIsolatedData(prisma, USER_ID, NO_FILES);

    expect(guests.map((guest) => guest.isActive)).toEqual([false]);
    expect(linkCountAtRevocation).toEqual([1]);
    expect(links.rows).toEqual([]);
  });

  it('une révocation d’invités qui échoue fait échouer la purge et garde le lien, fermé', async () => {
    const links = shareLinkTable([{ id: LINK_A, createdBy: USER_ID, isActive: true }]);
    const prisma = fakePrisma({
      conversationShareLink: links,
      participant: { findMany: jest.fn<any>().mockRejectedValue(new Error('mongo down')) },
    });

    await expect(purgeAccountIsolatedData(prisma, USER_ID, NO_FILES)).rejects.toThrow('mongo down');

    expect(links.rows).toHaveLength(1);
    expect(links.rows[0].isActive).toBe(false);
    expect(links.rows[0].guestRevocationPendingAt).toBeInstanceOf(Date);
  });

  it('runs every deletion even when every table is already empty (idempotent)', async () => {
    const prisma = fakePrisma();
    const summary = await purgeAccountIsolatedData(prisma, USER_ID, NO_FILES);
    expect(summary).toMatchObject({
      sessionsDeleted: 0,
      pushTokensDeleted: 0,
      voiceProfileDeleted: 0,
      shareLinksDeleted: 0,
      notificationsDeleted: 0,
      addressBookContactsDeleted: 0,
      contactJoinNoticesDeleted: 0,
      arrivalAnnouncementsDeleted: 0,
      sharedTranslationsDeleted: 0,
      relationConsentsDeleted: 0,
    });
  });
});

/**
 * Les liens de proximité (`UserRelation`, #13926) n'ont AUCUNE relation Prisma
 * vers `User` : sans purge explicite, la ligne d'un compte supprimé survivait,
 * et son identifiant restait un voisin de cercle pour la personne d'en face
 * (#13927). La ligne est partagée avec l'autre personne, mais elle ne désigne
 * plus personne une fois l'un des deux effacé.
 */
describe('purgeAccountIsolatedData — liens de proximité', () => {
  const OTHER = '507f1f77bcf86cd7994390ff';
  const THIRD = '507f1f77bcf86cd7994390fe';

  function relationTable(rows: Array<{ id: string; userLowId: string; userHighId: string }>) {
    const table = {
      rows: [...rows],
      deleteMany: jest.fn<any>(async ({ where }: { where: Record<string, unknown> }) => {
        const before = table.rows.length;
        table.rows = table.rows.filter((row) => !matchesMongoWhere(row, where));
        return { count: before - table.rows.length };
      }),
    };
    return table;
  }

  it('supprime tous les liens du compte, qu\'il soit le côté low ou le côté high, et laisse ceux des autres', async () => {
    const userRelation = relationTable([
      { id: 'r1', userLowId: USER_ID, userHighId: OTHER },
      { id: 'r2', userLowId: THIRD, userHighId: USER_ID },
      { id: 'r3', userLowId: THIRD, userHighId: OTHER },
    ]);

    const summary = await purgeAccountIsolatedData(fakePrisma({ userRelation }), USER_ID, NO_FILES);

    expect(userRelation.rows.map((row) => row.id)).toEqual(['r3']);
    expect(summary.relationsDeleted).toBe(2);
  });

  it('audit #13932 — efface aussi l\'agrégat des échanges par paire : qui a parlé à qui, jour par jour, ne survit pas au compte', async () => {
    const pairInteractionDay = relationTable([
      { id: 'd1', userLowId: USER_ID, userHighId: OTHER },
      { id: 'd2', userLowId: THIRD, userHighId: USER_ID },
      { id: 'd3', userLowId: THIRD, userHighId: OTHER },
    ]);

    const summary = await purgeAccountIsolatedData(fakePrisma({ pairInteractionDay }), USER_ID, NO_FILES);

    expect(pairInteractionDay.rows.map((row) => row.id)).toEqual(['d3']);
    expect(summary.pairInteractionDaysDeleted).toBe(2);
  });

  it('#21314 — efface le journal des suggestions d’amis, comme lecteur et comme personne proposée', async () => {
    const friendSuggestion = {
      rows: [
        { id: 'f1', userId: USER_ID, suggestedUserId: OTHER },
        { id: 'f2', userId: THIRD, suggestedUserId: USER_ID },
        { id: 'f3', userId: THIRD, suggestedUserId: OTHER },
      ],
      deleteMany: jest.fn<any>(async ({ where }: { where: Record<string, unknown> }) => {
        const before = friendSuggestion.rows.length;
        friendSuggestion.rows = friendSuggestion.rows.filter((row) => !matchesMongoWhere(row, where));
        return { count: before - friendSuggestion.rows.length };
      }),
    };

    const summary = await purgeAccountIsolatedData(fakePrisma({ friendSuggestion }), USER_ID, NO_FILES);

    expect(friendSuggestion.rows.map((row) => row.id)).toEqual(['f3']);
    expect(summary.friendSuggestionsDeleted).toBe(2);
  });

  it("#14399 — efface les consentements de cercle qu'il a donnés et ceux qu'on lui a donnés, et laisse ceux des autres", async () => {
    const consents = [
      { id: 's1', ownerId: USER_ID, otherId: OTHER },
      { id: 's2', ownerId: THIRD, otherId: USER_ID },
      { id: 's3', ownerId: THIRD, otherId: OTHER },
    ];
    const relationFeatureSetting = {
      rows: [...consents],
      deleteMany: jest.fn<any>(async ({ where }: { where: Record<string, unknown> }) => {
        const before = relationFeatureSetting.rows.length;
        relationFeatureSetting.rows = relationFeatureSetting.rows.filter((row) => !matchesMongoWhere(row, where));
        return { count: before - relationFeatureSetting.rows.length };
      }),
    };

    const summary = await purgeAccountIsolatedData(fakePrisma({ relationFeatureSetting }), USER_ID, NO_FILES);

    expect(relationFeatureSetting.rows.map((row) => row.id)).toEqual(['s3']);
    expect(summary.relationConsentsDeleted).toBe(2);
  });

  it("audit #14448 M1 — sa demande ACCEPTÉE ne refait pas de lui un Ami, et ses demandes en attente quittent la boîte de l'autre", async () => {
    const at = new Date('2026-10-01T00:00:00.000Z');
    const request = (id: string, senderId: string, receiverId: string, status: string) => ({
      id, senderId, receiverId, status, targetLevel: 'BLOOD', message: 'coucou', createdAt: at, updatedAt: at, respondedAt: status === 'accepted' ? at : null,
    });
    const store = relationStore({
      friendRequests: [
        request('f1', USER_ID, OTHER, 'accepted'),
        request('f2', THIRD, USER_ID, 'pending'),
        request('f3', THIRD, OTHER, 'accepted'),
      ],
      relations: [{ id: 'r1', userLowId: USER_ID, userHighId: OTHER, grantedByLow: 'BLOOD', grantedByHigh: 'BLOOD', origin: 'request', transitions: [] }],
    });
    expect(await niveauEffectifUniforme(store.prisma as never, OTHER, USER_ID)).toBe('BLOOD');

    const summary = await purgeAccountIsolatedData(fakePrisma({ ...store.prisma }), USER_ID, NO_FILES);

    expect(await niveauEffectifUniforme(store.prisma as never, OTHER, USER_ID)).toBe('PUBLIC');
    expect(store.friendRequests().map((row) => row.id)).toEqual(['f3']);
    expect(summary.friendRequestsDeleted).toBe(2);
  });
});

/**
 * Audit #14448 M2 — un identifiant vide ou indéfini ne doit RIEN effacer. Pour
 * Prisma, un champ `undefined` dans un `where` est IGNORÉ : `deleteMany({ where:
 * { userId: undefined } })` vise toute la collection. Le double applique cette
 * règle (`matchesMongoWhere`) : sans la garde, chaque table ci-dessous serait
 * vidée, et le témoin le verrait.
 */
describe('purgeAccountIsolatedData — un identifiant illisible est refusé avant toute suppression', () => {
  const OTHER = '507f1f77bcf86cd7994390ff';

  function tableOf(rows: Array<Record<string, unknown>>) {
    const table = {
      rows: [...rows],
      deleteMany: jest.fn<any>(async ({ where }: { where: Record<string, unknown> }) => {
        const before = table.rows.length;
        table.rows = table.rows.filter((row) => !matchesMongoWhere(row, where));
        return { count: before - table.rows.length };
      }),
    };
    return table;
  }

  it.each([undefined, null, '', '   ', 'pas-un-objectid', `${OTHER}0`])('%p : rejeté, et aucune ligne ne part', async (userId) => {
    const userSession = tableOf([{ id: 'u1', userId: OTHER }]);
    const userRelation = tableOf([{ id: 'r1', userLowId: OTHER, userHighId: USER_ID }]);
    const prisma = fakePrisma({ userSession, userRelation });

    await expect(purgeAccountIsolatedData(prisma, userId as never, NO_FILES)).rejects.toThrow('INVALID_USER_ID');

    expect(userSession.rows).toHaveLength(1);
    expect(userRelation.rows).toHaveLength(1);
    expect(userSession.deleteMany).not.toHaveBeenCalled();
    expect(prisma.notification.deleteMany).not.toHaveBeenCalled();
  });

  it('le double lit `undefined` comme Prisma : le champ est ignoré, la clause vise toutes les lignes', () => {
    expect(matchesMongoWhere({ userId: OTHER }, { userId: undefined })).toBe(true);
  });
});

/**
 * Une traduction partagée (#9899) est la version scellée d'un message que les
 * appareils des membres se passent par la passerelle ; `sharedById` est le
 * `Participant.id` de celui qui l'a partagée. La purge du compte la laissait
 * derrière : la contribution d'un compte supprimé restait servie, scellée mais
 * lisible pour qui détenait la clé, aussi longtemps que la base la gardait.
 *
 * Le double de la table APPLIQUE le `where` : ces témoins lisent les lignes qui
 * RESTENT.
 */
describe('purgeAccountIsolatedData — traductions partagées', () => {
  const AUTRE_UTILISATEUR = '507f1f77bcf86cd799439022';
  const PARTICIPANT_EN_A = '507f1f77bcf86cd799439b01';
  const PARTICIPANT_EN_B = '507f1f77bcf86cd799439b02';
  const PARTICIPANT_D_UN_AUTRE = '507f1f77bcf86cd799439b99';

  const participants = [
    { id: PARTICIPANT_EN_A, userId: USER_ID },
    { id: PARTICIPANT_EN_B, userId: USER_ID },
    { id: PARTICIPANT_D_UN_AUTRE, userId: AUTRE_UTILISATEUR },
  ];

  const prismaWith = (table: ReturnType<typeof sharedTranslationTable>) =>
    fakePrisma({
      participant: {
        findMany: jest.fn<any>(async ({ where }: { where: { userId: string } }) =>
          participants.filter((participant) => participant.userId === where.userId),
        ),
      },
      sharedTranslation: table.delegate,
    });

  it("efface ce que les participants du compte avaient partagé, dans toutes ses conversations", async () => {
    const table = sharedTranslationTable([
      sharedTranslationRow({ id: 'dans-A', sharedById: PARTICIPANT_EN_A }),
      sharedTranslationRow({ id: 'dans-B', sharedById: PARTICIPANT_EN_B }),
    ]);

    await purgeAccountIsolatedData(prismaWith(table), USER_ID);

    expect(table.remainingIds()).toEqual([]);
  });

  it("laisse ce que d'AUTRES participants ont partagé — y compris sur les messages du compte", async () => {
    const table = sharedTranslationTable([
      sharedTranslationRow({ id: 'du-compte', sharedById: PARTICIPANT_EN_A }),
      sharedTranslationRow({ id: "d'un-autre", sharedById: PARTICIPANT_D_UN_AUTRE }),
    ]);

    await purgeAccountIsolatedData(prismaWith(table), USER_ID);

    expect(table.remainingIds()).toEqual(["d'un-autre"]);
  });

  it('le dit dans son bilan, et une seconde passe ne trouve plus rien (idempotent)', async () => {
    const table = sharedTranslationTable([
      sharedTranslationRow({ sharedById: PARTICIPANT_EN_A }),
      sharedTranslationRow({ sharedById: PARTICIPANT_EN_B, targetLanguage: 'en' }),
    ]);
    const prisma = prismaWith(table);

    const first = await purgeAccountIsolatedData(prisma, USER_ID);
    const second = await purgeAccountIsolatedData(prisma, USER_ID);

    expect(first.sharedTranslationsDeleted).toBe(2);
    expect(second.sharedTranslationsDeleted).toBe(0);
  });

  it("une panne PROPAGE, comme celle des autres suppressions : l'appelant la journalise (aucune passe ne la rejoue, #10021)", async () => {
    const table = sharedTranslationTable([sharedTranslationRow({ sharedById: PARTICIPANT_EN_A })]);
    table.deleteMany.mockRejectedValueOnce(new Error('mongo down'));

    await expect(purgeAccountIsolatedData(prismaWith(table), USER_ID)).rejects.toThrow('mongo down');
  });
});

function fakeUserPrisma(overrides: Record<string, any> = {}) {
  return {
    user: { updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }) },
    ...overrides,
  } as any;
}

describe('purgeAccountIsolatedData — les packs du compte (#10151)', () => {
  it('efface ses choix, sa bibliothèque et ses fichiers, et le dit dans son bilan', async () => {
    const VOISIN = '507f1f77bcf86cd799439022';
    const db = fakePackDb({
      userStickerPack: [
        { id: 'c1', userId: USER_ID, packSlug: 'glory-frame.afrique', installedAt: new Date(), updatedAt: new Date() },
        { id: 'c2', userId: VOISIN, packSlug: 'mee', installedAt: new Date(), updatedAt: new Date() },
      ],
      userSticker: [{ id: 's1', userId: USER_ID, filePath: `stickers/${USER_ID}/a.webp` }],
      userPackOwnership: [
        { id: 'o1', userId: USER_ID, packKey: 'banner.echantillon', priceMeeshes: 25, requestId: 'achat-0001', acquiredAt: new Date() },
        { id: 'o2', userId: VOISIN, packKey: 'banner.echantillon', priceMeeshes: 25, requestId: 'achat-0002', acquiredAt: new Date() },
      ],
    });
    const files = fakeFileStore([`stickers/${USER_ID}/a.webp`, `stickers/${VOISIN}/b.webp`]);
    const prisma = fakePrisma(packTables(db));

    const summary = await purgeAccountIsolatedData(prisma, USER_ID, { packFiles: files.store });

    expect(db.tables.userStickerPack.rows.map((row) => row.id)).toEqual(['c2']);
    expect(db.tables.userSticker.rows).toEqual([]);
    expect([...files.files]).toEqual([`stickers/${VOISIN}/b.webp`]);
    expect(db.tables.userPackOwnership.rows.map((row) => row.id)).toEqual(['o2']);
    expect(summary.packs).toEqual({ choicesDeleted: 1, libraryDeleted: 1, submissionsDeleted: 0, publishedAnonymized: 0, filesDeleted: 1, ownershipsDeleted: 1, partnerProfilesDeleted: 0 });
  });
});

describe('purgeAccountIsolatedData — la position partagée du compte (#16987)', () => {
  it('éteint le partage du compte purgé, une fois, et rien sans l\'option', async () => {
    const endSharedLocation = jest.fn(async (_userId: string) => undefined);
    await purgeAccountIsolatedData(fakePrisma(), USER_ID, { ...NO_FILES, endSharedLocation });
    expect(endSharedLocation.mock.calls).toEqual([[USER_ID]]);
    await expect(purgeAccountIsolatedData(fakePrisma(), USER_ID, NO_FILES)).resolves.toBeDefined();
  });
});

describe('anonymizeUserIdentity', () => {
  it('derives username/email from the account id, never a shared constant', async () => {
    const prisma = fakeUserPrisma();
    await anonymizeUserIdentity(prisma, USER_ID);

    const [call] = (prisma.user.updateMany as jest.Mock<any>).mock.calls;
    const [{ where, data }] = call as [{ where: any; data: any }];

    expect(where).toEqual({ id: USER_ID, username: { not: `compte-supprime-${USER_ID}` } });
    expect(data.username).toBe(`compte-supprime-${USER_ID}`);
    expect(data.email).toBe(`compte-supprime-${USER_ID}@deleted.meeshy.invalid`);
  });

  it('vide les jours d’activité des trente premiers jours, donnée d’usage du compte (#20620)', async () => {
    const prisma = fakeUserPrisma();
    await anonymizeUserIdentity(prisma, USER_ID);

    const [{ data }] = (prisma.user.updateMany as jest.Mock<any>).mock.calls[0] as [{ data: any }];
    expect(data.signupActiveDays).toEqual([]);
  });

  it('clears the identity/contact/avatar fields', async () => {
    const prisma = fakeUserPrisma();
    await anonymizeUserIdentity(prisma, USER_ID);

    const [{ data }] = (prisma.user.updateMany as jest.Mock<any>).mock.calls[0] as [{ data: any }];
    expect(data).toMatchObject({
      firstName: 'Compte',
      lastName: 'supprimé',
      displayName: null,
      avatar: null,
      banner: null,
      bio: '',
      birthDate: null,
      phoneNumber: null,
      phoneCountryCode: null,
      referralCode: null,
      usernameHistory: [],
      searchTokens: [],
      blockedUserIds: [],
    });
  });

  it('efface la ville déclarée et le cercle qui la lit (#18862) : un compte supprimé ne dit plus où il vit', async () => {
    const prisma = fakeUserPrisma();
    await anonymizeUserIdentity(prisma, USER_ID);

    const [{ data }] = (prisma.user.updateMany as jest.Mock<any>).mock.calls[0] as [{ data: any }];
    expect(data).toMatchObject({ city: null, cityCircle: null });
  });

  it('efface la langue de la bio et ses traductions (#19395) : une traduction de la bio EST la bio', async () => {
    const prisma = fakeUserPrisma();
    await anonymizeUserIdentity(prisma, USER_ID);

    const [{ data }] = (prisma.user.updateMany as jest.Mock<any>).mock.calls[0] as [{ data: any }];
    expect(data).toMatchObject({ bio: '', bioLanguage: null, bioTranslations: null });
  });

  it('efface le fuseau de l’appareil et sa coupure (#18739) : ils disent où vit la personne', async () => {
    const prisma = fakeUserPrisma();
    await anonymizeUserIdentity(prisma, USER_ID);

    const [{ data }] = (prisma.user.updateMany as jest.Mock<any>).mock.calls[0] as [{ data: any }];
    expect(data).toMatchObject({ deviceTimeZone: null, localTimeSharingDisabledAt: null });
  });

  it('efface l’accord au partage du sommeil et sa version (#18740) : rien ne se range plus après le départ', async () => {
    const prisma = fakeUserPrisma();
    await anonymizeUserIdentity(prisma, USER_ID);

    const [{ data }] = (prisma.user.updateMany as jest.Mock<any>).mock.calls[0] as [{ data: any }];
    expect(data).toMatchObject({ sleepSharingConsentedAt: null, sleepSharingConsentVersion: null });
  });

  it('efface l’accord « je ne me sens pas bien » et sa version (#18749) : plus rien ne se déclare après le départ', async () => {
    const prisma = fakeUserPrisma();
    await anonymizeUserIdentity(prisma, USER_ID);

    const [{ data }] = (prisma.user.updateMany as jest.Mock<any>).mock.calls[0] as [{ data: any }];
    expect(data).toMatchObject({ unwellAlertConsentedAt: null, unwellAlertConsentVersion: null });
  });

  it('efface l’accord au partage des pas du jour et sa version (#18750) : plus rien ne se rapporte après le départ', async () => {
    const prisma = fakeUserPrisma();
    await anonymizeUserIdentity(prisma, USER_ID);

    const [{ data }] = (prisma.user.updateMany as jest.Mock<any>).mock.calls[0] as [{ data: any }];
    expect(data).toMatchObject({ activitySharingConsentedAt: null, activitySharingConsentVersion: null });
  });

  it('efface l’accord à l’agent Meeshy et sa version (#24284) : plus rien ne part vers un fournisseur d’IA', async () => {
    const prisma = fakeUserPrisma();
    await anonymizeUserIdentity(prisma, USER_ID);

    const [{ data }] = (prisma.user.updateMany as jest.Mock<any>).mock.calls[0] as [{ data: any }];
    expect(data).toMatchObject({ aiAgentConsentAt: null, aiAgentConsentVersion: null });
  });

  it('efface la coupure du mode de déplacement (#18742) : elle part avec le compte', async () => {
    const prisma = fakeUserPrisma();
    await anonymizeUserIdentity(prisma, USER_ID);

    const [{ data }] = (prisma.user.updateMany as jest.Mock<any>).mock.calls[0] as [{ data: any }];
    expect(data).toMatchObject({ motionSharingDisabledAt: null });
  });

  it('efface la couleur d’accent de la vitrine (#19201) : elle part avec le compte', async () => {
    const prisma = fakeUserPrisma();
    await anonymizeUserIdentity(prisma, USER_ID);
    const [{ data }] = (prisma.user.updateMany as jest.Mock<any>).mock.calls[0] as [{ data: any }];
    expect(data).toMatchObject({ profileAccentColor: null });
  });

  it('efface le fantôme global de position (#19203) : son réglage part avec le compte', async () => {
    const prisma = fakeUserPrisma();
    await anonymizeUserIdentity(prisma, USER_ID);
    const [{ data }] = (prisma.user.updateMany as jest.Mock<any>).mock.calls[0] as [{ data: any }];
    expect(data).toMatchObject({ locationGhostAt: null });
  });

  it('retire le contour d’avatar et la bannière de design ÉQUIPÉS (#10632) : un compte supprimé ne garde aucun décor de profil', async () => {
    const prisma = fakeUserPrisma();
    await anonymizeUserIdentity(prisma, USER_ID);

    const [{ data }] = (prisma.user.updateMany as jest.Mock<any>).mock.calls[0] as [{ data: any }];
    expect(data).toMatchObject({ equippedAvatarRing: null, equippedBanner: null, equippedBannerFrame: null });
  });

  it('clears authentication secrets — 2FA, Signal Protocol keys, and rehashes the password', async () => {
    const prisma = fakeUserPrisma();
    await anonymizeUserIdentity(prisma, USER_ID);

    const [{ data }] = (prisma.user.updateMany as jest.Mock<any>).mock.calls[0] as [{ data: any }];
    expect(data).toMatchObject({
      password: '$2b$12$hash-de-test',
      twoFactorSecret: null,
      twoFactorBackupCodes: [],
      twoFactorPendingSecret: null,
      twoFactorChallengeHash: null,
      twoFactorChallengeExpiresAt: null,
      signalIdentityKeyPublic: null,
      signalIdentityKeyPrivate: null,
      signalRegistrationId: null,
      signalPreKeyBundleVersion: null,
    });
  });

  it('never touches engagement/streak aggregates — a decided exclusion, not an oversight', async () => {
    const prisma = fakeUserPrisma();
    await anonymizeUserIdentity(prisma, USER_ID);

    const [{ data }] = (prisma.user.updateMany as jest.Mock<any>).mock.calls[0] as [{ data: any }];
    expect(data).not.toHaveProperty('engagementScore');
    expect(data).not.toHaveProperty('currentStreakDays');
    expect(data).not.toHaveProperty('longestStreakDays');
    expect(data).not.toHaveProperty('lastStreakDate');
  });

  it('reports anonymized:true when the row was actually rewritten', async () => {
    const prisma = fakeUserPrisma({ user: { updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }) } });
    const summary = await anonymizeUserIdentity(prisma, USER_ID);
    expect(summary).toEqual({ userId: USER_ID, anonymized: true });
  });

  it('is idempotent — a second run matches nothing (already-anonymized username excluded) and reports anonymized:false', async () => {
    const prisma = fakeUserPrisma({ user: { updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }) } });
    const summary = await anonymizeUserIdentity(prisma, USER_ID);
    expect(summary).toEqual({ userId: USER_ID, anonymized: false });
  });
});
