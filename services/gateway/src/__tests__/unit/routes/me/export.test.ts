/**
 * Unit tests for routes/me/export.ts
 * Tests the GET /export data portability endpoint.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

// ─── Mocks ────────────────────────────────────────────────────────────────────

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({
      info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn(),
    })),
  },
}));

// ─── Import after mocks ───────────────────────────────────────────────────────

import { dataExportRoutes } from '../../../../routes/me/export';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const USER_ID = 'usr-export-test-0001';

const mockUser = {
  id: USER_ID, username: 'alice', displayName: 'Alice', firstName: 'Alice',
  lastName: 'Smith', email: 'alice@example.com', phoneNumber: null, bio: null,
  avatar: null, banner: null, systemLanguage: 'fr', regionalLanguage: null,
  customDestinationLanguage: null, timezone: 'Europe/Paris',
  createdAt: new Date('2024-01-01'), lastActiveAt: new Date('2024-06-01'),
};

const mockMessages = [{
  id: 'msg-1', conversationId: 'conv-1', content: 'Hello', originalLanguage: 'fr',
  messageType: 'text', messageSource: 'user', createdAt: new Date('2024-06-01'), editedAt: null,
}];

const mockParticipations = [{
  conversationId: 'conv-1', role: 'member', joinedAt: new Date('2024-01-15'),
  conversation: {
    id: 'conv-1', title: 'Work Chat', type: 'group', createdAt: new Date('2024-01-15'),
    participants: [
      { userId: USER_ID, displayName: 'Alice', avatar: null, type: 'user' },
      { userId: 'user-2', displayName: 'Bob', avatar: null, type: 'user' },
    ],
  },
}];

function makeMocks() {
  return {
    userFindUnique: jest.fn<any>().mockResolvedValue(mockUser),
    participantFindMany: jest.fn<any>()
      .mockResolvedValue([])  // tout autre lecteur (appels, #11277) : aucun participant
      .mockResolvedValueOnce([{ id: 'part-1' }])  // for messages: participant ids
      .mockResolvedValueOnce(mockParticipations),  // for contacts
    messageFindMany: jest.fn<any>().mockResolvedValue(mockMessages),
    messageCount: jest.fn<any>().mockResolvedValue(mockMessages.length),
  };
}

async function buildApp(opts: {
  auth?: 'authenticated' | 'unauthenticated';
  mocks?: ReturnType<typeof makeMocks>;
  profileLinkVisits?: jest.Mock;
  emailInvitations?: jest.Mock;
} = {}): Promise<{ app: FastifyInstance; mocks: ReturnType<typeof makeMocks> }> {
  const { auth = 'authenticated', mocks = makeMocks() } = opts;

  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', {
    user: { findUnique: mocks.userFindUnique },
    participant: { findMany: mocks.participantFindMany },
    message: { findMany: mocks.messageFindMany, count: mocks.messageCount },
    // Les liens d'adresse (#18863) : un compte qui n'en a aucun.
    trackingLink: { findMany: jest.fn().mockResolvedValue([]) },
    // Les visites du lien de profil (#19206) : aucune, sauf mention contraire.
    profileLinkVisitDay: { findMany: opts.profileLinkVisits ?? jest.fn().mockResolvedValue([]) },
    // Les invitations par e-mail (#19207) : aucune, sauf mention contraire.
    emailInvitation: { findMany: opts.emailInvitations ?? jest.fn().mockResolvedValue([]) },
    // #3633 — le défaut "toutes les types" en couvre désormais dix, pas trois ;
    // ce fichier ne teste que profile/messages/contacts, ces doubles évitent
    // seulement qu'un modèle non simulé fasse lever le chemin par défaut.
    post: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    postComment: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    reaction: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    postReaction: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    commentReaction: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    messageAttachment: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    postMedia: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    userVoiceModel: { findFirst: jest.fn().mockResolvedValue(null) },
    userSession: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    securityEvent: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    // Le jeu (#9384) : des collections vides, comme un compte qui n'a jamais joué.
    ...Object.fromEntries(
      ['gameProfile', 'leaguePseudonym', 'leagueMembership', 'gameWeekPoints', 'gameDuo', 'gameSeason', 'gameTrophy', 'atlasStamp', 'dailyMission', 'gloryLedger', 'meeshLedger', 'mythicSeat', 'gamePhotoMoment'].map(
        (model) => [model, { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) }],
      ),
    ),
    // Les packs (#10151) : aucun choix, aucune bibliothèque, aucune proposition.
    ...Object.fromEntries(
      ['userStickerPack', 'userSticker', 'stickerPack', 'userPackOwnership', 'communityAppearancePack', 'lensPack', 'partnerProfile'].map(
        (model) => [model, { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) }],
      ),
    ),
    // La télémétrie de lecture (#10499, O6) : un compte qui n'a rien lu.
    ...Object.fromEntries(
      ['postImpression', 'postEngagement', 'postView', 'contentEvent'].map(
        (model) => [model, { findMany: jest.fn().mockResolvedValue([]) }],
      ),
    ),
    // La télémétrie d'appel (#11277) : un compte qui n'a jamais appelé.
    callParticipant: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    // Les cercles (#14400) : aucun lien, aucun échange, aucun consentement, aucune position du Sang (#13937).
    ...Object.fromEntries(
      ['userRelation', 'pairInteractionDay', 'relationFeatureSetting', 'bloodLocationPoint', 'bloodLocationConsultation'].map(
        (model) => [model, { findMany: jest.fn().mockResolvedValue([]) }],
      ),
    ),
  } as any);

  app.decorate('authenticate', async (req: FastifyRequest) => {
    (req as any).authContext = auth === 'authenticated'
      ? { isAuthenticated: true, userId: USER_ID, registeredUser: { id: USER_ID } }
      : { isAuthenticated: false, registeredUser: null };
  });

  await app.register(dataExportRoutes);
  await app.ready();
  return { app, mocks };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('GET /export — authentication', () => {
  it('returns 401 when not authenticated', async () => {
    const { app } = await buildApp({ auth: 'unauthenticated' });
    const res = await app.inject({ method: 'GET', url: '/export' });
    expect(res.statusCode).toBe(401);
    await app.close();
  });
});

describe('GET /export — default JSON (all types)', () => {
  it('returns 200 and calls profile, message, and contacts queries', async () => {
    const { app, mocks } = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/export' });
    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
    expect(mocks.userFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: USER_ID } })
    );
    expect(mocks.messageFindMany).toHaveBeenCalled();
    expect(mocks.participantFindMany).toHaveBeenCalled();
    await app.close();
  });

  it('includes profile, messages, and contacts in serialized response', async () => {
    const { app } = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/export' });
    const body = res.json() as any;
    expect(res.statusCode).toBe(200);
    expect(body.data).toBeDefined();
    expect(body.data.exportDate).toBeDefined();
    expect(body.data.format).toBe('json');
    // #3633 — le défaut couvre désormais les treize types (le jeu, #9384, les événements de sécurité, #9614, et les packs, #10151, en plus), pas seulement les trois
    // premiers (l'export RGPD ne doit pas exiger de connaître chaque catégorie).
    expect(body.data.requestedTypes).toEqual([
      'profile', 'messages', 'contacts', 'posts', 'stories', 'comments', 'reactions', 'media', 'voiceProfile', 'sessions', 'securityEvents', 'game', 'packs',
      'readingActivity',
      'calls',
      'relations',
    ]);
    expect(body.data.profile).toBeDefined();
    expect(body.data.profile.id).toBe(USER_ID);
    expect(body.data.messages).toBeDefined();
    expect(Array.isArray(body.data.messages)).toBe(true);
    expect(body.data.messagesCount).toBe(1);
    expect(body.data.contacts).toBeDefined();
    expect(Array.isArray(body.data.contacts)).toBe(true);
    expect(body.data.contactsCount).toBe(1);
    await app.close();
  });
});

describe('GET /export — profile only', () => {
  it('returns 200 and only calls user.findUnique', async () => {
    const { app, mocks } = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/export?types=profile' });
    expect(res.statusCode).toBe(200);
    expect(mocks.userFindUnique).toHaveBeenCalled();
    expect(mocks.messageFindMany).not.toHaveBeenCalled();
    await app.close();
  });
});

describe('GET /export — la ville déclarée (#18862)', () => {
  it('lit et rend la ville et le cercle qui la lit dans la section profile', async () => {
    const mocks = {
      ...makeMocks(),
      userFindUnique: jest.fn<any>().mockResolvedValue({ ...mockUser, city: 'Dakar', cityCircle: 'FRIEND' }),
    };
    const { app } = await buildApp({ mocks });
    const res = await app.inject({ method: 'GET', url: '/export?types=profile' });
    expect(res.statusCode).toBe(200);
    const [{ select }] = mocks.userFindUnique.mock.calls[0] as [{ select: Record<string, boolean> }];
    expect(select).toMatchObject({ city: true, cityCircle: true });
    expect(res.json().data.profile).toMatchObject({ city: 'Dakar', cityCircle: 'FRIEND' });
    await app.close();
  });
});

describe('GET /export — messages only', () => {
  it('returns 200 and calls participant then message queries', async () => {
    const mocks = {
      ...makeMocks(),
      participantFindMany: jest.fn<any>().mockResolvedValue([{ id: 'part-1' }]),
    };
    const { app } = await buildApp({ mocks });
    const res = await app.inject({ method: 'GET', url: '/export?types=messages' });
    expect(res.statusCode).toBe(200);
    expect(mocks.participantFindMany).toHaveBeenCalled();
    expect(mocks.messageFindMany).toHaveBeenCalled();
    expect(mocks.userFindUnique).not.toHaveBeenCalled();
    await app.close();
  });
});

describe('GET /export — plus de messages qu’une page n’en porte (#26460)', () => {
  const tenThousand = Array.from({ length: 10_000 }, (_, index) => ({ ...mockMessages[0], id: `msg-${index}` }));
  const heavyAccount = (page: readonly unknown[]) => ({
    ...makeMocks(),
    participantFindMany: jest.fn<any>().mockResolvedValue([{ id: 'part-1' }]),
    messageFindMany: jest.fn<any>().mockResolvedValue(page),
    messageCount: jest.fn<any>().mockResolvedValue(12_000),
  });

  it('dit le total, dit qu’il en reste, et dit où reprendre', async () => {
    const { app } = await buildApp({ mocks: heavyAccount(tenThousand) });
    const { data } = (await app.inject({ method: 'GET', url: '/export?types=messages' })).json();
    expect(data.messages).toHaveLength(10_000);
    expect(data).toMatchObject({ messagesCount: 12_000, messagesHasMore: true, messagesNextOffset: 10_000 });
    await app.close();
  });

  it('reprend où la page précédente s’arrête, et dit que c’est la dernière', async () => {
    const mocks = heavyAccount(tenThousand.slice(0, 2_000));
    const { app } = await buildApp({ mocks });
    const { data } = (await app.inject({ method: 'GET', url: '/export?types=messages&offset=10000' })).json();
    expect(mocks.messageFindMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 10_000 }));
    expect(data).toMatchObject({ messagesCount: 12_000, messagesHasMore: false, messagesNextOffset: null });
    await app.close();
  });
});

describe('GET /export — contacts only', () => {
  it('returns 200 and calls participant findMany with isActive', async () => {
    const mocks = {
      ...makeMocks(),
      participantFindMany: jest.fn<any>().mockResolvedValue(mockParticipations),
    };
    const { app } = await buildApp({ mocks });
    const res = await app.inject({ method: 'GET', url: '/export?types=contacts' });
    expect(res.statusCode).toBe(200);
    expect(mocks.participantFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ isActive: true }) })
    );
    await app.close();
  });
});

describe('GET /export — plus de conversations qu’une page n’en porte (#26460)', () => {
  const seat = (index: number) => ({ ...mockParticipations[0], conversationId: `conv-${index}` });
  const appWith = async (page: readonly unknown[], total: number) => {
    const mocks = { ...makeMocks(), participantFindMany: jest.fn<any>().mockResolvedValue(page) };
    const { app } = await buildApp({ mocks });
    const participantCount = jest.fn<any>().mockResolvedValue(total);
    Object.assign((app as any).prisma.participant, { count: participantCount });
    return { app, mocks, participantCount };
  };

  it('dit le total, dit qu’il en reste, et dit où reprendre', async () => {
    const { app } = await appWith(Array.from({ length: 10_000 }, (_, index) => seat(index)), 10_400);
    const { data } = (await app.inject({ method: 'GET', url: '/export?types=contacts' })).json();
    expect(data.contacts).toHaveLength(10_000);
    expect(data).toMatchObject({ contactsCount: 10_400, contactsHasMore: true, contactsNextOffset: 10_000 });
    await app.close();
  });

  it('reprend où la page précédente s’arrête, et dit que c’est la dernière', async () => {
    const { app, mocks } = await appWith([seat(10_000)], 10_001);
    const { data } = (await app.inject({ method: 'GET', url: '/export?types=contacts&offset=10000' })).json();
    expect(mocks.participantFindMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 10_000, take: 10_000 }));
    expect(data).toMatchObject({ contactsCount: 10_001, contactsHasMore: false, contactsNextOffset: null });
    await app.close();
  });

  it('rend à un compte ordinaire la section qu’il recevait, sans lecture de plus', async () => {
    const { app, participantCount } = await appWith(mockParticipations, 0);
    const { data } = (await app.inject({ method: 'GET', url: '/export?types=contacts' })).json();
    expect(data).toMatchObject({
      contacts: [{ conversationId: 'conv-1', conversationName: 'Work Chat', conversationType: 'group', role: 'member', joinedAt: '2024-01-15T00:00:00.000Z', participants: [{ displayName: 'Bob', type: 'user' }] }],
      contactsCount: 1, contactsHasMore: false, contactsNextOffset: null,
    });
    expect(participantCount).not.toHaveBeenCalled();
    await app.close();
  });
});

describe('GET /export — CSV format', () => {
  it('returns 200 for csv format with all types', async () => {
    const { app } = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/export?format=csv' });
    expect(res.statusCode).toBe(200);
    await app.close();
  });

  it('returns 200 for csv format with contacts only', async () => {
    const mocks = {
      ...makeMocks(),
      participantFindMany: jest.fn<any>().mockResolvedValue(mockParticipations),
    };
    const { app } = await buildApp({ mocks });
    const res = await app.inject({ method: 'GET', url: '/export?format=csv&types=contacts' });
    expect(res.statusCode).toBe(200);
    await app.close();
  });

  it('returns 200 for csv format with empty messages list', async () => {
    const mocks = {
      ...makeMocks(),
      participantFindMany: jest.fn<any>().mockResolvedValue([{ id: 'part-1' }]),
      messageFindMany: jest.fn<any>().mockResolvedValue([]),
    };
    const { app } = await buildApp({ mocks });
    const res = await app.inject({ method: 'GET', url: '/export?format=csv&types=profile,messages' });
    expect(res.statusCode).toBe(200);
    await app.close();
  });

  it('includes csv data in serialized response', async () => {
    const { app } = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/export?format=csv' });
    const body = res.json() as any;
    expect(res.statusCode).toBe(200);
    expect(body.data).toBeDefined();
    expect(body.data.format).toBe('csv');
    expect(body.data.csv).toBeDefined();
    expect(typeof body.data.csv).toBe('object');
    await app.close();
  });
});

describe('GET /export — invalid types filtered', () => {
  it('returns 200 and filters invalid type values', async () => {
    const mocks = {
      ...makeMocks(),
      participantFindMany: jest.fn<any>().mockResolvedValue(mockParticipations),
    };
    const { app } = await buildApp({ mocks });
    const res = await app.inject({ method: 'GET', url: '/export?types=profile,invalid,contacts' });
    expect(res.statusCode).toBe(200);
    await app.close();
  });
});

describe('GET /export — error handling', () => {
  it('returns 500 on DB error', async () => {
    const mocks = {
      ...makeMocks(),
      userFindUnique: jest.fn<any>().mockRejectedValue(new Error('db crash')),
    };
    const { app } = await buildApp({ mocks });
    const res = await app.inject({ method: 'GET', url: '/export?types=profile' });
    expect(res.statusCode).toBe(500);
    await app.close();
  });
});

describe('GET /export — couleur d’accent de la vitrine (#19201)', () => {
  it('lit et rend la couleur d’accent choisie dans la section profile', async () => {
    const mocks = {
      ...makeMocks(),
      userFindUnique: jest.fn<any>().mockResolvedValue({ ...mockUser, profileAccentColor: '#A855F7' }),
    };
    const { app } = await buildApp({ mocks });
    const res = await app.inject({ method: 'GET', url: '/export?types=profile' });
    expect(res.statusCode).toBe(200);
    const [{ select }] = mocks.userFindUnique.mock.calls[0] as [{ select: Record<string, boolean> }];
    expect(select).toMatchObject({ profileAccentColor: true });
    expect(res.json().data.profile).toMatchObject({ profileAccentColor: '#A855F7' });
    await app.close();
  });
});

describe('GET /export — accord aux alertes de chute (#18748)', () => {
  it('lit et rend la date et la version de l’accord dans la section profile', async () => {
    const consentedAt = new Date('2026-11-19T09:00:00.000Z');
    const mocks = {
      ...makeMocks(),
      userFindUnique: jest.fn<any>().mockResolvedValue({ ...mockUser, fallAlertConsentedAt: consentedAt, fallAlertConsentVersion: '2026-11-19' }),
    };
    const { app } = await buildApp({ mocks });
    const res = await app.inject({ method: 'GET', url: '/export?types=profile' });
    expect(res.statusCode).toBe(200);
    const [{ select }] = mocks.userFindUnique.mock.calls[0] as [{ select: Record<string, boolean> }];
    expect(select).toMatchObject({ fallAlertConsentedAt: true, fallAlertConsentVersion: true });
    expect(res.json().data.profile).toMatchObject({ fallAlertConsentedAt: consentedAt.toISOString(), fallAlertConsentVersion: '2026-11-19' });
    await app.close();
  });
});

describe('GET /export — accord au partage du sommeil (#18740)', () => {
  it('lit et rend la date et la version de l’accord propre au sommeil dans la section profile', async () => {
    const consentedAt = new Date('2026-11-30T09:00:00.000Z');
    const mocks = {
      ...makeMocks(),
      userFindUnique: jest.fn<any>().mockResolvedValue({ ...mockUser, sleepSharingConsentedAt: consentedAt, sleepSharingConsentVersion: '2026-11-30' }),
    };
    const { app } = await buildApp({ mocks });
    const res = await app.inject({ method: 'GET', url: '/export?types=profile' });
    expect(res.statusCode).toBe(200);
    const [{ select }] = mocks.userFindUnique.mock.calls[0] as [{ select: Record<string, boolean> }];
    expect(select).toMatchObject({ sleepSharingConsentedAt: true, sleepSharingConsentVersion: true });
    expect(res.json().data.profile).toMatchObject({ sleepSharingConsentedAt: consentedAt.toISOString(), sleepSharingConsentVersion: '2026-11-30' });
    await app.close();
  });
});

describe('GET /export — coupure du mode de déplacement (#18742)', () => {
  it('lit et rend la date de la coupure globale du partage du mode de déplacement dans la section profile', async () => {
    const cutAt = new Date('2026-11-30T09:00:00.000Z');
    const mocks = {
      ...makeMocks(),
      userFindUnique: jest.fn<any>().mockResolvedValue({ ...mockUser, motionSharingDisabledAt: cutAt }),
    };
    const { app } = await buildApp({ mocks });
    const res = await app.inject({ method: 'GET', url: '/export?types=profile' });
    expect(res.statusCode).toBe(200);
    const [{ select }] = mocks.userFindUnique.mock.calls[0] as [{ select: Record<string, boolean> }];
    expect(select).toMatchObject({ motionSharingDisabledAt: true });
    expect(res.json().data.profile).toMatchObject({ motionSharingDisabledAt: cutAt.toISOString() });
    await app.close();
  });
});

describe('GET /export — fuseau de l’appareil (#18739)', () => {
  it('lit et rend le fuseau rapporté par l’appareil et la coupure de l’heure locale', async () => {
    const cutAt = new Date('2026-11-30T09:00:00.000Z');
    const mocks = {
      ...makeMocks(),
      userFindUnique: jest.fn<any>().mockResolvedValue({ ...mockUser, deviceTimeZone: 'Asia/Tokyo', localTimeSharingDisabledAt: cutAt }),
    };
    const { app } = await buildApp({ mocks });
    const res = await app.inject({ method: 'GET', url: '/export?types=profile' });
    expect(res.statusCode).toBe(200);
    const [{ select }] = mocks.userFindUnique.mock.calls[0] as [{ select: Record<string, boolean> }];
    expect(select).toMatchObject({ deviceTimeZone: true, localTimeSharingDisabledAt: true });
    expect(res.json().data.profile).toMatchObject({ deviceTimeZone: 'Asia/Tokyo', localTimeSharingDisabledAt: cutAt.toISOString() });
    await app.close();
  });
});

describe('GET /export — jours d’activité des trente premiers jours (#20620)', () => {
  it('lit et rend les jours gardés dans la section profile', async () => {
    const mocks = {
      ...makeMocks(),
      userFindUnique: jest.fn<any>().mockResolvedValue({ ...mockUser, signupActiveDays: [0, 1, 7] }),
    };
    const { app } = await buildApp({ mocks });
    const res = await app.inject({ method: 'GET', url: '/export?types=profile' });
    expect(res.statusCode).toBe(200);
    const [{ select }] = mocks.userFindUnique.mock.calls[0] as [{ select: Record<string, boolean> }];
    expect(select).toMatchObject({ signupActiveDays: true });
    expect(res.json().data.profile).toMatchObject({ signupActiveDays: [0, 1, 7] });
    await app.close();
  });
});

describe('GET /export — visites de mon lien de profil (#19206)', () => {
  it('rend, dans la section profile, chaque jour compté et son nombre de visites', async () => {
    const profileLinkVisits = jest.fn<any>().mockResolvedValue([{ day: new Date('2026-11-17T00:00:00.000Z'), visits: 57 }]);
    const { app } = await buildApp({ profileLinkVisits });
    const res = await app.inject({ method: 'GET', url: '/export?types=profile' });
    expect(res.statusCode).toBe(200);
    expect(profileLinkVisits).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: USER_ID } }));
    expect(res.json().data.profile.profileLinkVisits).toEqual([{ day: '2026-11-17', visits: 57 }]);
    await app.close();
  });
});

describe('GET /export — mes invitations par e-mail (#19207)', () => {
  it('rend, dans la section profile, chaque invitation avec son adresse masquée et ses relances', async () => {
    const emailInvitations = jest.fn<any>().mockResolvedValue([
      { email: 'marie.dupont@gmail.com', sentAt: new Date('2026-11-13T12:00:00.000Z'), resendCount: 1, lastResentAt: new Date('2026-11-16T12:00:00.000Z') },
      { email: 'jo@x.io', sentAt: new Date('2026-11-01T08:00:00.000Z'), resendCount: null, lastResentAt: null },
    ]);
    const { app } = await buildApp({ emailInvitations });
    const res = await app.inject({ method: 'GET', url: '/export?types=profile' });
    expect(res.statusCode).toBe(200);
    expect(emailInvitations).toHaveBeenCalledWith(expect.objectContaining({ where: { senderId: USER_ID }, take: expect.any(Number) }));
    expect(res.body).not.toContain('marie.dupont');
    expect(res.json().data.profile.emailInvitations).toEqual([
      { maskedEmail: 'ma•••••@gmail.com', sentAt: '2026-11-13T12:00:00.000Z', resendCount: 1, lastResentAt: '2026-11-16T12:00:00.000Z' },
      { maskedEmail: 'j•••••@x.io', sentAt: '2026-11-01T08:00:00.000Z', resendCount: 0, lastResentAt: null },
    ]);
    await app.close();
  });
});

describe('GET /export — accord « je ne me sens pas bien » (#18749)', () => {
  it('lit et rend la date et la version de l’accord propre au malaise dans la section profile', async () => {
    const consentedAt = new Date('2026-11-30T09:00:00.000Z');
    const mocks = {
      ...makeMocks(),
      userFindUnique: jest.fn<any>().mockResolvedValue({ ...mockUser, unwellAlertConsentedAt: consentedAt, unwellAlertConsentVersion: '2026-11-30' }),
    };
    const { app } = await buildApp({ mocks });
    const res = await app.inject({ method: 'GET', url: '/export?types=profile' });
    expect(res.statusCode).toBe(200);
    const [{ select }] = mocks.userFindUnique.mock.calls[0] as [{ select: Record<string, boolean> }];
    expect(select).toMatchObject({ unwellAlertConsentedAt: true, unwellAlertConsentVersion: true });
    expect(res.json().data.profile).toMatchObject({ unwellAlertConsentedAt: consentedAt.toISOString(), unwellAlertConsentVersion: '2026-11-30' });
    await app.close();
  });
});

describe('GET /export — accord au partage des pas du jour (#18750)', () => {
  it('lit et rend la date et la version de l’accord propre à l’activité dans la section profile', async () => {
    const consentedAt = new Date('2026-12-04T09:00:00.000Z');
    const mocks = {
      ...makeMocks(),
      userFindUnique: jest.fn<any>().mockResolvedValue({ ...mockUser, activitySharingConsentedAt: consentedAt, activitySharingConsentVersion: '2026-12-04' }),
    };
    const { app } = await buildApp({ mocks });
    const res = await app.inject({ method: 'GET', url: '/export?types=profile' });
    expect(res.statusCode).toBe(200);
    const [{ select }] = mocks.userFindUnique.mock.calls[0] as [{ select: Record<string, boolean> }];
    expect(select).toMatchObject({ activitySharingConsentedAt: true, activitySharingConsentVersion: true });
    expect(res.json().data.profile).toMatchObject({ activitySharingConsentedAt: consentedAt.toISOString(), activitySharingConsentVersion: '2026-12-04' });
    await app.close();
  });
});
