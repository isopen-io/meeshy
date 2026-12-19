/**
 * #24912 — LA FICHE OUVERTE SUIT EN DIRECT CE QUE SON SUJET CHANGE.
 *
 * `user:updated` porte désormais la FICHE (bio, décor, voix, ville, adresses, fuseau,
 * langues), mais jamais une charge commune : chaque lecteur reçoit la fiche que
 * `GET /directory/people/:handle` lui servirait, composée par les mêmes portes. Ce qui
 * se garde ici : la charge d'un lecteur ne dit QUE les champs de la fiche, chacun
 * présent (`null` = « non servi à toi »), et deux lecteurs de cercles différents
 * reçoivent deux charges différentes.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

import {
  PROFILE_FICHE_FIELDS,
  emitProfileFicheToReaders,
  ficheChangesOf,
  type FicheComposer,
  type FicheReader,
} from '../../../../services/notifications/profile-fiche-push';
import { publicProfileChanges } from '../../../../services/notifications/user-updated-payload';

const SUBJECT = 'subject-0000000000000001';

const makeIO = () => {
  const emit = jest.fn();
  const to = jest.fn((_room: string) => ({ emit }));
  return { io: { to, emit } as never, to, emit };
};

const subjectRow = { id: SUBJECT, city: 'Lyon', cityCircle: 'FRIEND', timezone: 'Europe/Paris', bio: 'Bonjour' };

const makePrisma = (opts: { subject?: Record<string, unknown> | null; roles?: Array<{ id: string; role: string }> }) => {
  const findFirst = jest.fn(async (_args: unknown) => (opts.subject === undefined ? subjectRow : opts.subject));
  const findMany = jest.fn(async (_args: unknown) => opts.roles ?? []);
  return { prisma: { user: { findFirst, findMany } } as never, findFirst, findMany };
};

const deliver = () => {
  const signal = jest.fn((_readerId: string) => undefined);
  const onError = jest.fn((_error: unknown) => undefined);
  return { signal, onError, deps: (io: never, prisma: never, compose: FicheComposer) => ({ io, prisma, compose, signal, onError }) };
};

const servedTo = (reader: FicheReader): Record<string, unknown> => ({
  id: SUBJECT,
  email: 'leak@example.com',
  isOnline: true,
  lastActiveAt: new Date(),
  bio: 'Bonjour',
  profileDecor: { avatarRing: null, banner: null, bannerFrame: null },
  voicePublic: true,
  voiceSampleUrl: 'https://cdn/voice.m4a',
  voiceSampleDurationMs: 4200,
  voiceQuality: 0.9,
  ...(reader.id === 'ami' ? { city: 'Lyon', timezone: 'Europe/Paris', addresses: [{ id: 'a1', title: 'Site', url: 'https://x', glyph: 'link' }] } : {}),
});

describe('ficheChangesOf — la fiche servie devient la charge de user:updated', () => {
  it('ne garde que les champs de la fiche : ni identifiant, ni e-mail, ni présence', () => {
    const changes = ficheChangesOf(servedTo({ id: 'ami', presence: { userId: 'ami', role: 'USER' } }));
    expect(Object.keys(changes).sort()).toEqual([...PROFILE_FICHE_FIELDS].sort());
    expect(changes).not.toHaveProperty('email');
    expect(changes).not.toHaveProperty('isOnline');
    expect(changes).not.toHaveProperty('lastActiveAt');
    expect(changes).not.toHaveProperty('id');
  });

  it('dit « non servi à toi » par null, jamais par une clé absente — sinon le client garderait l’ancienne ville', () => {
    const changes = ficheChangesOf({ bio: 'Bonjour' });
    expect(changes.city).toBeNull();
    expect(changes.timezone).toBeNull();
    expect(changes.profileDecor).toBeNull();
    expect(changes.voicePublic).toBe(false);
    expect(changes.voiceSampleUrl).toBeNull();
    expect(changes.addresses).toEqual([]);
    expect(changes.lockedAddresses).toEqual([]);
    expect(changes.languages).toEqual([]);
    expect(changes.bioTranslation).toBeNull();
  });
});

describe('emitProfileFicheToReaders — une fiche par lecteur, jamais une charge commune', () => {
  it('compose la fiche de CHAQUE lecteur avec son rôle, et l’envoie à sa seule room', async () => {
    const { io, to, emit } = makeIO();
    const { prisma } = makePrisma({ roles: [{ id: 'ami', role: 'USER' }, { id: 'connaissance', role: 'MODERATOR' }] });
    const compose = jest.fn(async (reader: FicheReader, _row: Record<string, unknown>) => servedTo(reader));

    await emitProfileFicheToReaders(deliver().deps(io, prisma, compose), { userId: SUBJECT, readers: ['ami', 'connaissance'] });

    expect(compose.mock.calls.map(([reader]) => reader)).toEqual([
      { id: 'ami', presence: { userId: 'ami', role: 'USER' } },
      { id: 'connaissance', presence: { userId: 'connaissance', role: 'MODERATOR' } },
    ]);
    expect(to.mock.calls.map(([room]) => room)).toEqual([ROOMS.user('ami'), ROOMS.user('connaissance')]);
    const [[eventAmi, ami], [eventConnaissance, connaissance]] = emit.mock.calls as Array<[string, { userId: string; changes: Record<string, unknown> }]>;
    expect(eventAmi).toBe(SERVER_EVENTS.USER_UPDATED);
    expect(eventConnaissance).toBe(SERVER_EVENTS.USER_UPDATED);
    expect(ami.userId).toBe(SUBJECT);
    expect(ami.changes.city).toBe('Lyon');
    expect(ami.changes.timezone).toBe('Europe/Paris');
    expect(connaissance.changes.city).toBeNull();
    expect(connaissance.changes.timezone).toBeNull();
    expect(connaissance.changes.addresses).toEqual([]);
    expect(connaissance.changes.bio).toBe('Bonjour');
  });

  it('lit le sujet UNE fois, par la projection de la fiche publique — jamais l’e-mail ni le mot de passe', async () => {
    const { io } = makeIO();
    const { prisma, findFirst } = makePrisma({ roles: [{ id: 'ami', role: 'USER' }, { id: 'proche', role: 'USER' }] });
    await emitProfileFicheToReaders(deliver().deps(io, prisma, async (reader) => servedTo(reader)), { userId: SUBJECT, readers: ['ami', 'proche'] });

    expect(findFirst).toHaveBeenCalledTimes(1);
    const select = (findFirst.mock.calls[0][0] as { select: Record<string, unknown> }).select;
    for (const column of ['bio', 'city', 'cityCircle', 'timezone', 'equippedAvatarRing', 'voiceModel', 'isOnline', 'deactivatedAt']) {
      expect(select).toHaveProperty(column);
    }
    expect(select).not.toHaveProperty('email');
    expect(select).not.toHaveProperty('password');
    expect(select).not.toHaveProperty('phoneNumber');
  });

  it('ne pousse rien quand personne ne lit, sans lire le sujet', async () => {
    const { io, emit } = makeIO();
    const { prisma, findFirst } = makePrisma({});
    const { deps, signal } = deliver();
    await emitProfileFicheToReaders(deps(io, prisma, async (reader) => servedTo(reader)), { userId: SUBJECT, readers: [] });
    expect(findFirst).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
    expect(signal).not.toHaveBeenCalled();
  });

  it('le sujet introuvable ne pousse aucune fiche, et chaque lecteur garde son signal', async () => {
    const { io, emit } = makeIO();
    const { prisma } = makePrisma({ subject: null, roles: [{ id: 'ami', role: 'USER' }] });
    const { deps, signal } = deliver();
    await emitProfileFicheToReaders(deps(io, prisma, async (reader) => servedTo(reader)), { userId: SUBJECT, readers: ['ami'] });
    expect(emit).not.toHaveBeenCalled();
    expect(signal.mock.calls).toEqual([['ami']]);
  });

  it('un lecteur sans compte retrouvé ne reçoit pas de fiche — la loi de présence ne juge pas un rôle inconnu — mais son signal', async () => {
    const { io, to } = makeIO();
    const { prisma } = makePrisma({ roles: [{ id: 'ami', role: 'USER' }] });
    const { deps, signal } = deliver();
    await emitProfileFicheToReaders(deps(io, prisma, async (reader) => servedTo(reader)), { userId: SUBJECT, readers: ['ami', 'parti'] });
    expect(to.mock.calls.map(([room]) => room)).toEqual([ROOMS.user('ami')]);
    expect(signal.mock.calls.map(([id]) => id).sort()).toEqual(['ami', 'parti']);
  });

  it('une composition qui échoue ne retient que la fiche de SON lecteur : il garde son signal, les autres reçoivent la leur', async () => {
    const { io, to } = makeIO();
    const { prisma } = makePrisma({ roles: [{ id: 'casse', role: 'USER' }, { id: 'ami', role: 'USER' }] });
    const compose = async (reader: FicheReader) => {
      if (reader.id === 'casse') throw new Error('relation read failed');
      return servedTo(reader);
    };
    const { deps, signal } = deliver();
    await emitProfileFicheToReaders(deps(io, prisma, compose), { userId: SUBJECT, readers: ['casse', 'ami'] });
    expect(to.mock.calls.map(([room]) => room)).toEqual([ROOMS.user('ami')]);
    expect(signal.mock.calls.map(([id]) => id).sort()).toEqual(['ami', 'casse']);
  });

  it('un lecteur que la composition REFUSE (le sujet l’a bloqué) ne reçoit ni fiche ni signal', async () => {
    const { io, to } = makeIO();
    const { prisma } = makePrisma({ roles: [{ id: 'bloque', role: 'USER' }, { id: 'ami', role: 'USER' }] });
    const compose = async (reader: FicheReader) => (reader.id === 'bloque' ? null : servedTo(reader));
    const { deps, signal } = deliver();
    await emitProfileFicheToReaders(deps(io, prisma, compose), { userId: SUBJECT, readers: ['bloque', 'ami'] });
    expect(to.mock.calls.map(([room]) => room)).toEqual([ROOMS.user('ami')]);
    expect(signal.mock.calls).toEqual([['ami']]);
  });

  it('une lecture du sujet qui échoue rend à chaque lecteur son signal, et se dit', async () => {
    const { io, emit } = makeIO();
    const { prisma, findFirst } = makePrisma({});
    findFirst.mockRejectedValueOnce(new Error('mongo down'));
    const { deps, signal, onError } = deliver();
    await emitProfileFicheToReaders(deps(io, prisma, async (reader) => servedTo(reader)), { userId: SUBJECT, readers: ['ami', 'proche'] });
    expect(emit).not.toHaveBeenCalled();
    expect(signal.mock.calls.map(([id]) => id)).toEqual(['ami', 'proche']);
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

describe('le signal suit SA fiche, lecteur par lecteur', () => {
  it('chaque lecteur reçoit sa fiche PUIS son signal, sans attendre les vagues suivantes', async () => {
    const readers = Array.from({ length: 9 }, (_unused, index) => `lecteur-${index}`);
    const journal: string[] = [];
    const emit = jest.fn((event: string) => journal.push(event));
    const io = { to: jest.fn((room: string) => ({ emit: (event: string) => emit(`${event}@${room}`) })) } as never;
    const { prisma } = makePrisma({ roles: readers.map((id) => ({ id, role: 'USER' })) });
    const compose = async (reader: FicheReader) => {
      journal.push(`compose@${reader.id}`);
      return servedTo(reader);
    };
    const signal = (readerId: string) => {
      journal.push(`signal@${readerId}`);
    };

    await emitProfileFicheToReaders({ io, prisma, compose, signal }, { userId: SUBJECT, readers });

    const at = (entry: string) => journal.indexOf(entry);
    for (const id of readers) {
      expect(at(`${SERVER_EVENTS.USER_UPDATED}@${ROOMS.user(id)}`)).toBeLessThan(at(`signal@${id}`));
    }
    expect(at('signal@lecteur-0')).toBeLessThan(at('compose@lecteur-8'));
  });
});

describe('la charge COMMUNE de user:updated ne porte jamais la fiche', () => {
  it('vers les co-membres d’un groupe, bio, ville, fuseau, voix et adresses sont retirés : la fiche ne part que composée pour son lecteur', () => {
    const changes = publicProfileChanges({
      displayName: 'Ada',
      ...ficheChangesOf(servedTo({ id: 'ami', presence: { userId: 'ami', role: 'USER' } })),
    });
    expect(changes).toEqual({ displayName: 'Ada' });
  });
});
