/**
 * #13935 — qui peut parler à qui par le talkie : dès Proche, sous la préférence de
 * réception du destinataire (#14407), jamais dans une paire que le serveur ne lit pas
 * (E10, #14408 : filtre canonique, toute casse, tout mode inconnu), et en repli vocal
 * quand l'autre est en appel, en Ne pas déranger, déconnecté — ou quand sa présence
 * n'est pas servie (audit #14459, M2 : le même code, quel que soit l'état).
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { TALKIE_NOT_ALLOWED, judgeTalkie, pairHasE2eeDirectConversation, type TalkieGateDb } from '../../../../services/talkie/talkieGate';
import { talkieWakeChannel } from '../../../../services/talkie/talkiePush';
import { TALKIE_ERROR_CODES, TALKIE_FALLBACK_VOICE_MESSAGE } from '@meeshy/shared/types/talkie';
import { relationStore } from '../../../helpers/user-relation-store';
import { matchesMongoWhere } from '../../../helpers/mongo-where';
import { AUTRE, MOI, NOW, lien } from '../../../helpers/relation-app';

type Options = {
  readonly level?: string;
  readonly blocked?: boolean;
  readonly talkieBlocked?: boolean;
  readonly notification?: Record<string, unknown>;
  /** Le mode de chiffrement de la conversation directe de la paire ; absent ⇒ pas de conversation. */
  readonly directMode?: string | null | 'absent';
  readonly inCall?: boolean;
  readonly connected?: boolean;
  readonly presenceServed?: boolean;
  readonly recipient?: Record<string, unknown>;
  readonly sender?: Record<string, unknown>;
  /** La voix est scellée sur l'appareil (#13949). */
  readonly sealed?: boolean;
  /** Le canal de réveil du destinataire (#17142) : absent ⇒ aucune dépendance de réveil. */
  readonly wake?: 'pushtotalk' | 'push' | null | 'throws' | { readonly miss: 'no-token' | 'apns-not-configured' | 'fcm-not-configured' | 'push-disabled' };
  /** L'instant du jugement (#14482) ; absent ⇒ `NOW` (12:00Z, le jour en UTC). */
  readonly now?: Date;
};

function db(options: Options = {}) {
  const store = relationStore({ relations: options.level ? [lien(options.level, options.level)] : [] });
  const users = new Map([MOI, AUTRE].map((id) => [id, {
    id, role: 'USER', isActive: true, deletedAt: null, deactivatedAt: null, birthDate: null,
    blockedUserIds: options.blocked && id === AUTRE ? [MOI] : [],
    ...(id === AUTRE ? options.recipient ?? {} : options.sender ?? {}),
  }]));
  const conversation = options.directMode === undefined
    ? null
    : { id: 'c1', type: 'direct', ...(options.directMode === 'absent' ? {} : { encryptionMode: options.directMode }) };
  const participants = conversation ? [MOI, AUTRE].map((userId) => ({ id: `p-${userId}`, userId, isActive: true, conversationId: 'c1', conversation })) : [];
  const participantFindMany = jest.fn(async (args: { where: Record<string, unknown> }) =>
    participants.filter((p) => matchesMongoWhere(p as never, args.where as never)).map((p) => ({ id: p.id, userId: p.userId, conversationId: p.conversationId })));
  const accountParticipants = jest.fn(async (args: { where: { userId: string } }) => [{ id: `p-${args.where.userId}` }]);
  const participantFindFirst = jest.fn(async (args: { where: { userId: string; conversationId: { in: string[] } } }) =>
    participants.find((p) => p.userId === args.where.userId && args.where.conversationId.in.includes(p.conversationId)) ?? null);
  return {
    user: {
      findUnique: async (args: { where: { id: string } }) => users.get(args.where.id) ?? null,
      findFirst: async (args: { where: { OR: Array<{ id: string; blockedUserIds: { has: string } }> } }) =>
        args.where.OR.map((b) => users.get(b.id)).find((u, i) => u !== undefined && (u.blockedUserIds as string[]).includes(args.where.OR[i].blockedUserIds.has)) ?? null,
    },
    friendRequest: store.prisma.friendRequest,
    userRelation: store.prisma.userRelation,
    relationFeatureSetting: { findUnique: async () => (options.talkieBlocked ? { talkieBlockedAt: NOW } : null) },
    userPreferences: { findUnique: async () => (options.notification ? { notification: options.notification } : null) },
    participant: {
      findMany: (args: { where: Record<string, unknown> }) =>
        ('conversation' in args.where ? participantFindMany(args) : accountParticipants(args as { where: { userId: string } })),
      findFirst: participantFindFirst,
    },
    callParticipant: {
      findFirst: async (args: { where: { participantId: { in: string[] } } }) =>
        (options.inCall && args.where.participantId.in.includes(`p-${AUTRE}`) ? { id: 'cp' } : null),
    },
    participantFindMany,
    participantFindFirst,
  };
}

const juger = async (options: Options = {}) => {
  const prisma = db(options);
  const presenceServed = jest.fn(async (_viewer: { userId: string; role: string }, _targetId: string) => options.presenceServed ?? true);
  const recipientConnected = jest.fn(async () => options.connected ?? true);
  const wakeChannel = jest.fn(async (_userId: string) => {
    if (options.wake === 'throws') throw new Error('mongo');
    return options.wake ?? null;
  });
  const verdict = await judgeTalkie(
    { prisma: prisma as unknown as TalkieGateDb, now: () => options.now ?? NOW, recipientConnected, presenceServed, ...(options.wake === undefined ? {} : { wakeChannel }) },
    MOI,
    AUTRE,
    { sealed: options.sealed ?? false },
  );
  return { verdict, prisma, presenceServed, recipientConnected, wakeChannel };
};

describe('#16623 — l\'équipe a le talkie sans lien', () => {
  const equipe = { sender: { role: 'MODERATOR' }, recipient: { role: 'ADMIN' } };

  it('deux comptes de l\'équipe sans lien : la voix passe', async () => {
    expect((await juger(equipe)).verdict).toEqual({ ok: true });
  });

  it('un compte de l\'équipe face à un utilisateur ordinaire : refusé comme un inconnu', async () => {
    const ordinaire = await juger({ recipient: { role: 'USER' } });
    expect((await juger({ sender: { role: 'ADMIN' }, recipient: { role: 'USER' } })).verdict).toEqual(ordinaire.verdict);
    expect(ordinaire.verdict).toMatchObject(TALKIE_NOT_ALLOWED);
  });

  it('un rôle de cible inconnu n\'ouvre rien', async () => {
    expect((await juger({ sender: { role: 'ADMIN' }, recipient: { role: 'SUPERADMIN' } })).verdict).toMatchObject(TALKIE_NOT_ALLOWED);
  });

  it('la réception reste celle du destinataire : le rôle ne franchit pas un talkie coupé', async () => {
    expect((await juger({ ...equipe, talkieBlocked: true })).verdict).toMatchObject({ ok: false, code: TALKIE_ERROR_CODES.BLOCKED });
    expect((await juger({ ...equipe, notification: { talkieEnabled: false } })).verdict).toMatchObject({ ok: false, code: TALKIE_ERROR_CODES.BLOCKED });
  });

  it('le blocage ferme entre deux comptes de l\'équipe', async () => {
    expect((await juger({ ...equipe, blocked: true })).verdict).toMatchObject(TALKIE_NOT_ALLOWED);
  });
});

describe('#13935 — la loi : dès Proche', () => {
  it.each(['CLOSE', 'BLOOD'])('%s : ouvert', async (level) => {
    expect((await juger({ level })).verdict).toEqual({ ok: true });
  });

  it.each([undefined, 'ACQUAINTANCE', 'FRIEND'])('sous Proche (%s) : TALKIE_NOT_ALLOWED', async (level) => {
    expect((await juger({ level })).verdict).toMatchObject({ ok: false, code: 'TALKIE_NOT_ALLOWED' });
  });

  it('un blocage entre les deux : TALKIE_NOT_ALLOWED, indistinct d’un lien trop faible', async () => {
    const visible = ({ verdict }: Awaited<ReturnType<typeof juger>>) => (verdict.ok ? verdict : { ok: verdict.ok, code: verdict.code, message: verdict.message });
    expect(visible(await juger({ level: 'BLOOD', blocked: true }))).toEqual(visible(await juger({ level: 'FRIEND' })));
  });

  it.each([
    ['inactif', { isActive: false }],
    ['supprimé', { deletedAt: NOW }],
    ['désactivé', { deactivatedAt: NOW }],
  ])('un destinataire %s : TALKIE_NOT_ALLOWED, jamais un repli vocal vers lui', async (_cas, recipient) => {
    expect((await juger({ level: 'BLOOD', recipient })).verdict).toMatchObject({ ok: false, code: 'TALKIE_NOT_ALLOWED' });
  });
});

describe('#13935 / #14407 — la préférence de réception, active par défaut', () => {
  it('coupée pour moi par le destinataire : TALKIE_BLOCKED', async () => {
    expect((await juger({ level: 'CLOSE', talkieBlocked: true })).verdict).toMatchObject({ ok: false, code: 'TALKIE_BLOCKED' });
  });

  it('coupée pour tous (« Recevoir le talkie ») : TALKIE_BLOCKED', async () => {
    expect((await juger({ level: 'CLOSE', notification: { talkieEnabled: false } })).verdict).toMatchObject({ ok: false, code: 'TALKIE_BLOCKED' });
  });
});

describe('#14408 (E10) — jamais de clair à côté d’une conversation que le serveur ne lit pas', () => {
  it.each(['e2ee', 'E2EE', 'mls-futur'])('conversation directe en « %s » : TALKIE_E2EE_CONVERSATION', async (directMode) => {
    expect((await juger({ level: 'BLOOD', directMode })).verdict).toMatchObject({ ok: false, code: 'TALKIE_E2EE_CONVERSATION' });
  });

  it.each([['server'], ['hybrid'], [null], ['absent']])('conversation directe en « %s » : ouvert', async (directMode) => {
    expect((await juger({ level: 'BLOOD', directMode: directMode as string | null })).verdict).toEqual({ ok: true });
  });

  it('le chiffrement ne se juge qu’APRÈS la loi : un lien trop faible n’apprend rien du chiffrement de la paire', async () => {
    const { verdict, prisma } = await juger({ level: 'FRIEND', directMode: 'e2ee' });

    expect(verdict).toMatchObject({ code: 'TALKIE_NOT_ALLOWED' });
    expect(prisma.participantFindMany).not.toHaveBeenCalled();
  });
});

describe('#13935 — repli en message vocal', () => {
  it.each([
    ['en appel', { inCall: true }],
    ['sans appareil connecté', { connected: false }],
    ['en Ne pas déranger', { notification: { dndEnabled: true, dndStartTime: '00:00', dndEndTime: '23:59', dndDays: [] } }],
  ])('destinataire %s : TALKIE_FALLBACK_VOICE', async (_cas, options) => {
    expect((await juger({ level: 'CLOSE', ...options })).verdict).toMatchObject({ ok: false, code: 'TALKIE_FALLBACK_VOICE' });
  });

  it.each([
    ['disponible', {}],
    ['en appel', { inCall: true }],
    ['déconnecté', { connected: false }],
  ])('M2 — présence masquée, destinataire %s : le MÊME repli, sans lire sa disponibilité', async (_cas, options) => {
    const { verdict, recipientConnected } = await juger({ level: 'BLOOD', presenceServed: false, ...options });

    expect(verdict).toMatchObject({ ok: false, code: 'TALKIE_FALLBACK_VOICE' });
    expect(recipientConnected).not.toHaveBeenCalled();
  });

  it('la présence est demandée pour CE lecteur, avec son rôle', async () => {
    const { presenceServed } = await juger({ level: 'CLOSE' });

    expect(presenceServed).toHaveBeenCalledWith({ userId: MOI, role: 'USER' }, AUTRE);
  });
});

describe('#26131 — « Ne pas déranger » du destinataire, à l’heure de son appareil', () => {
  const NIGHT = { dndEnabled: true, dndStartTime: '22:00', dndEndTime: '08:00', dndDays: [], dndUtcOffsetMinutes: 0 };
  const zoneAt = (hour: number): string => {
    const offset = (hour - NOW.getUTCHours() + 36) % 24 - 12;
    return offset === 0 ? 'Etc/GMT' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
  };

  it.each([[23, false], [15, true]])('il est %i h chez lui ⇒ ouverture permise : %s', async (hour, ok) => {
    const { verdict } = await juger({ level: 'CLOSE', notification: NIGHT, recipient: { deviceTimeZone: zoneAt(hour) } });
    expect(verdict.ok).toBe(ok);
  });
});

describe('#14482 — les heures calmes du talkie : la nuit de la politique, à l’heure du destinataire', () => {
  /** La zone `Etc/GMT` où `at` marque `hour` (signe inversé : `Etc/GMT-5` = UTC+5). */
  const zoneAt = (at: Date, hour: number): string => {
    const offset = (hour - at.getUTCHours() + 36) % 24 - 12;
    return offset === 0 ? 'Etc/GMT' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
  };

  it.each([[21], [8]])('il est %i h dans User.timezone, DND non posé : repli vocal, cause quiet-hours', async (hour) => {
    const { verdict } = await juger({ level: 'CLOSE', recipient: { timezone: zoneAt(NOW, hour) } });

    expect(verdict).toMatchObject({ ok: false, code: TALKIE_ERROR_CODES.FALLBACK_VOICE, cause: 'quiet-hours', message: TALKIE_FALLBACK_VOICE_MESSAGE });
  });

  it.each([[20], [9]])('il est %i h dans User.timezone : ouvert (21 h incluse, 9 h exclue)', async (hour) => {
    expect((await juger({ level: 'CLOSE', recipient: { timezone: zoneAt(NOW, hour) } })).verdict).toEqual({ ok: true });
  });

  it.each([
    ['2026-10-31T20:59:00Z', true],
    ['2026-10-31T21:00:00Z', false],
    ['2026-10-31T21:30:00Z', false],
    ['2026-10-31T08:59:00Z', false],
    ['2026-10-31T09:00:00Z', true],
  ])('à %s en UTC, granularité heure : ouvert = %s', async (iso, ok) => {
    const { verdict } = await juger({ level: 'CLOSE', now: new Date(iso), recipient: { timezone: 'UTC' } });

    expect(verdict.ok).toBe(ok);
    if (!ok) expect(verdict).toMatchObject({ ok: false, code: TALKIE_ERROR_CODES.FALLBACK_VOICE, cause: 'quiet-hours' });
  });

  it('DND activé, fenêtre 23 h → 7 h, 22 h chez lui : ouvert, la nuit de la politique ne s’y ajoute pas', async () => {
    const zone = zoneAt(NOW, 22);

    expect((await juger({
      level: 'CLOSE',
      notification: { dndEnabled: true, dndStartTime: '23:00', dndEndTime: '07:00', dndDays: [] },
      recipient: { deviceTimeZone: zone, timezone: zone },
    })).verdict).toEqual({ ok: true });
  });

  it.each([
    ['inscrit à Paris, vit à Montréal, 15 h chez lui', '2026-11-10T20:00:00Z', { timezone: 'Europe/Paris', deviceTimeZone: 'America/Toronto' }, true],
    ['inscrit à Paris, vit à Montréal, 3 h chez lui', '2026-11-10T08:00:00Z', { timezone: 'Europe/Paris', deviceTimeZone: 'America/Toronto' }, false],
    ['fuseau du compte absent, à Tokyo, 7 h chez lui', '2026-11-09T22:00:00Z', { deviceTimeZone: 'Asia/Tokyo' }, false],
    ['fuseau du compte absent, à Tokyo, 12 h chez lui', '2026-11-10T03:00:00Z', { deviceTimeZone: 'Asia/Tokyo' }, true],
    ['fuseau de l’appareil illisible : celui du compte, 7 h à Tokyo', '2026-11-09T22:30:00Z', { deviceTimeZone: 'Zone/Inconnue', timezone: 'Asia/Tokyo' }, false],
    ['fuseau de l’appareil illisible : celui du compte, 12 h à Tokyo', '2026-11-10T03:00:00Z', { deviceTimeZone: 'Zone/Inconnue', timezone: 'Asia/Tokyo' }, true],
    ['aucun fuseau : UTC, la nuit', '2026-11-10T22:00:00Z', {}, false],
    ['aucun fuseau : UTC, le jour', '2026-11-10T12:00:00Z', {}, true],
    ['deux fuseaux illisibles : UTC, la nuit', '2026-11-10T22:00:00Z', { deviceTimeZone: 'Zone/Inconnue', timezone: 'Zone/Inconnue' }, false],
  ])('%s (%s)', async (_cas, iso, recipient, ok) => {
    const { verdict } = await juger({ level: 'CLOSE', now: new Date(iso), recipient });

    expect(verdict.ok).toBe(ok);
    if (!ok) expect(verdict).toMatchObject({ code: TALKIE_ERROR_CODES.FALLBACK_VOICE, cause: 'quiet-hours' });
  });

  it('le décalage figé du « Ne pas déranger » éteint ne décide pas de la nuit', async () => {
    expect((await juger({ level: 'CLOSE', notification: { dndEnabled: false, dndUtcOffsetMinutes: 600 } })).verdict).toEqual({ ok: true });
  });

  it('entre deux Sangs, la nuit ne tait rien : la voix passe, ou réveille', async () => {
    const recipient = { deviceTimeZone: zoneAt(NOW, 2) };

    expect((await juger({ level: 'BLOOD', recipient })).verdict).toEqual({ ok: true });
    expect((await juger({ level: 'BLOOD', connected: false, wake: 'push', recipient })).verdict).toEqual({ ok: true, delivery: 'waking', channel: 'push' });
  });

  it('entre deux Sangs, un « Ne pas déranger » posé se respecte', async () => {
    const { verdict } = await juger({
      level: 'BLOOD',
      notification: { dndEnabled: true, dndStartTime: '22:00', dndEndTime: '08:00', dndDays: [] },
      recipient: { deviceTimeZone: zoneAt(NOW, 2) },
    });

    expect(verdict).toMatchObject({ ok: false, code: TALKIE_ERROR_CODES.FALLBACK_VOICE, cause: 'dnd' });
  });

  it('deux comptes de l’équipe sans lien de Sang : la nuit se tait comme pour un Proche', async () => {
    const { verdict } = await juger({ sender: { role: 'MODERATOR' }, recipient: { role: 'ADMIN', deviceTimeZone: zoneAt(NOW, 2) } });

    expect(verdict).toMatchObject({ ok: false, code: TALKIE_ERROR_CODES.FALLBACK_VOICE, cause: 'quiet-hours' });
  });

  it('déconnecté, la nuit, canal push : repli, aucun réveil demandé', async () => {
    const { verdict, wakeChannel } = await juger({
      level: 'CLOSE',
      connected: false,
      wake: 'push',
      recipient: { timezone: zoneAt(NOW, 21) },
    });

    expect(verdict).toMatchObject({ ok: false, code: TALKIE_ERROR_CODES.FALLBACK_VOICE });
    expect(wakeChannel).not.toHaveBeenCalled();
  });

  it('présence masquée, la nuit, déconnecté : le même repli, sans lire la disponibilité ni réveiller', async () => {
    const { verdict, recipientConnected, wakeChannel } = await juger({
      level: 'BLOOD',
      presenceServed: false,
      connected: false,
      wake: 'push',
      recipient: { timezone: zoneAt(NOW, 22) },
    });

    expect(verdict).toMatchObject({ ok: false, code: TALKIE_ERROR_CODES.FALLBACK_VOICE, cause: 'presence-masked' });
    expect(recipientConnected).not.toHaveBeenCalled();
    expect(wakeChannel).not.toHaveBeenCalled();
  });

  it('la nuit partage le code et le message des autres replis : le client n’apprend rien de plus', async () => {
    const verdicts = await Promise.all([
      juger({ level: 'CLOSE', recipient: { timezone: zoneAt(NOW, 22) } }),
      juger({ level: 'BLOOD', presenceServed: false }),
      juger({ level: 'BLOOD', inCall: true }),
      juger({ level: 'BLOOD', connected: false }),
    ]);
    const visibles = verdicts.map(({ verdict }) => (verdict.ok ? null : { code: verdict.code, message: verdict.message }));

    expect(new Set(visibles.map((v) => JSON.stringify(v))).size).toBe(1);
    expect(visibles[0]).toEqual({ code: TALKIE_ERROR_CODES.FALLBACK_VOICE, message: TALKIE_FALLBACK_VOICE_MESSAGE });
  });
});

describe('#17094 — l’ouverture ne fait pas attendre ce qui peut se lire ensemble', () => {
  it('le chiffrement de la paire et la présence servie se lisent EN MÊME TEMPS, une fois la loi passée', async () => {
    const prisma = db({ level: 'CLOSE' });
    let releaseE2ee: () => void = () => undefined;
    const e2eeHeld = new Promise<void>((resolve) => { releaseE2ee = resolve; });
    const lookup = prisma.participant.findMany;
    prisma.participant.findMany = ((args: { where: Record<string, unknown> }) =>
      ('conversation' in args.where ? e2eeHeld.then(() => lookup(args)) : lookup(args))) as typeof lookup;
    const presenceServed = jest.fn(async () => true);
    const recipientConnected = jest.fn(async () => true);

    const judging = judgeTalkie({ prisma: prisma as unknown as TalkieGateDb, now: () => NOW, recipientConnected, presenceServed }, MOI, AUTRE);
    for (let i = 0; i < 20; i += 1) await Promise.resolve();

    expect(presenceServed).toHaveBeenCalledTimes(1);
    releaseE2ee();
    expect(await judging).toEqual({ ok: true });
  });

  it('une paire chiffrée garde son refus même quand la présence n’est pas servie', async () => {
    expect((await juger({ level: 'BLOOD', directMode: 'e2ee', presenceServed: false })).verdict)
      .toMatchObject({ ok: false, code: 'TALKIE_E2EE_CONVERSATION' });
  });
});

describe('#18034 — le contrôle E2EE d’une paire ne coûte qu’une lecture', () => {
  type ParticipationRow = {
    readonly id: string;
    readonly userId: string;
    readonly isActive: boolean;
    readonly conversationId: string;
    readonly conversation: { readonly id: string; readonly type: string; readonly encryptionMode?: string };
  };
  const row = (userId: string, conversationId: string, encryptionMode = 'e2ee', isActive = true): ParticipationRow => ({
    id: `p-${userId}-${conversationId}`,
    userId,
    isActive,
    conversationId,
    conversation: { id: conversationId, type: 'direct', encryptionMode },
  });
  const e2eeDb = (rows: readonly ParticipationRow[]) => {
    const findMany = jest.fn(async (args: { where: Record<string, unknown> }) =>
      rows.filter((r) => matchesMongoWhere(r as never, args.where as never)).map((r) => ({ userId: r.userId, conversationId: r.conversationId })));
    const findFirst = jest.fn(async (args: { where: Record<string, unknown> }) => {
      const found = rows.find((r) => matchesMongoWhere(r as never, args.where as never));
      return found ? { id: found.id } : null;
    });
    return { prisma: { participant: { findMany, findFirst } } as unknown as Parameters<typeof pairHasE2eeDirectConversation>[0], findMany, findFirst };
  };

  it('un tête-à-tête chiffré partagé par les deux, actifs : vrai, en une seule lecture', async () => {
    const { prisma, findMany, findFirst } = e2eeDb([row(MOI, 'c1'), row(AUTRE, 'c1')]);

    expect(await pairHasE2eeDirectConversation(prisma, MOI, AUTRE)).toBe(true);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it.each(['e2ee', 'E2EE', 'mls-futur'])('un tête-à-tête partagé en « %s » : vrai, comme avant', async (mode) => {
    const { prisma } = e2eeDb([row(MOI, 'c1', mode), row(AUTRE, 'c1', mode)]);

    expect(await pairHasE2eeDirectConversation(prisma, MOI, AUTRE)).toBe(true);
  });

  it.each([
    ['seul l’émetteur', [row(MOI, 'c1')]],
    ['seul le destinataire', [row(AUTRE, 'c1')]],
    ['deux conversations chiffrées distinctes', [row(MOI, 'c1'), row(AUTRE, 'c2')]],
    ['le destinataire a quitté la conversation', [row(MOI, 'c1'), row(AUTRE, 'c1', 'e2ee', false)]],
    ['l’émetteur a quitté la conversation', [row(MOI, 'c1', 'e2ee', false), row(AUTRE, 'c1')]],
    ['un tête-à-tête partagé que le serveur lit', [row(MOI, 'c1', 'server'), row(AUTRE, 'c1', 'server')]],
  ])('%s : faux', async (_cas, rows) => {
    const { prisma, findMany, findFirst } = e2eeDb(rows);

    expect(await pairHasE2eeDirectConversation(prisma, MOI, AUTRE)).toBe(false);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('la même personne deux fois n’est pas une paire : faux', async () => {
    const { prisma } = e2eeDb([row(MOI, 'c1')]);

    expect(await pairHasE2eeDirectConversation(prisma, MOI, MOI)).toBe(false);
  });

  it('à travers la porte, le contrôle E2EE ne lit participant qu’une fois', async () => {
    const { verdict, prisma } = await juger({ level: 'BLOOD', directMode: 'e2ee' });

    expect(verdict).toMatchObject({ ok: false, code: 'TALKIE_E2EE_CONVERSATION' });
    expect(prisma.participantFindMany).toHaveBeenCalledTimes(1);
    expect(prisma.participantFindFirst).not.toHaveBeenCalled();
  });
});

describe('#17131 — chaque refus nomme sa cause exacte, pour le journal', () => {
  it.each([
    ['compte désactivé', { level: 'BLOOD', recipient: { isActive: false } }, 'account'],
    ['lien trop faible', { level: 'FRIEND' }, 'relation-level'],
    ['blocage', { level: 'BLOOD', blocked: true }, 'relation-blocked'],
    ['talkie coupé pour moi', { level: 'BLOOD', talkieBlocked: true }, 'consent'],
    ['paire chiffrée', { level: 'BLOOD', directMode: 'e2ee' }, 'e2ee'],
    ['présence masquée', { level: 'BLOOD', presenceServed: false }, 'presence-masked'],
    ['en appel', { level: 'BLOOD', inCall: true }, 'in-call'],
    ['sans appareil connecté', { level: 'BLOOD', connected: false }, 'not-connected'],
    ['en Ne pas déranger', { level: 'BLOOD', notification: { dndEnabled: true, dndStartTime: '00:00', dndEndTime: '23:59', dndDays: [] } }, 'dnd'],
  ])('%s : la cause est nommée', async (_cas, options, cause) => {
    expect((await juger(options as Options)).verdict).toMatchObject({ ok: false, cause });
  });

  it('les causes du repli vocal partagent UN code et UN message : le client n’en apprend rien de plus', async () => {
    const verdicts = await Promise.all([
      juger({ level: 'BLOOD', presenceServed: false }),
      juger({ level: 'BLOOD', inCall: true }),
      juger({ level: 'BLOOD', connected: false }),
    ]);
    const visibles = verdicts.map(({ verdict }) => (verdict.ok ? null : { code: verdict.code, message: verdict.message }));
    expect(new Set(visibles.map((v) => JSON.stringify(v))).size).toBe(1);
  });
});

describe('#17142 — un Proche sans socket mais joignable par push : la voix le réveille', () => {
  const DND = { dndEnabled: true, dndStartTime: '00:00', dndEndTime: '23:59', dndDays: [] };

  it.each(['pushtotalk', 'push'] as const)('destinataire déconnecté avec un canal %s : ouverture en mode waking', async (wake) => {
    const { verdict, wakeChannel } = await juger({ level: 'CLOSE', connected: false, wake });

    expect(verdict).toEqual({ ok: true, delivery: 'waking', channel: wake });
    expect(wakeChannel).toHaveBeenCalledWith(AUTRE);
  });

  it('sans aucun canal de push : le repli inchangé', async () => {
    expect((await juger({ level: 'CLOSE', connected: false, wake: null })).verdict).toMatchObject({ ok: false, code: 'TALKIE_FALLBACK_VOICE', cause: 'not-connected' });
  });

  it('une lecture des jetons qui échoue : le repli, jamais une ouverture sur un doute ni une panne', async () => {
    expect((await juger({ level: 'CLOSE', connected: false, wake: 'throws' })).verdict).toMatchObject({ ok: false, code: 'TALKIE_FALLBACK_VOICE' });
  });

  it.each([
    ['en appel', { inCall: true }],
    ['en Ne pas déranger', { notification: DND }],
    ['les pushs coupés', { notification: { pushEnabled: false } }],
  ])('déconnecté ET %s : le repli, aucun réveil demandé', async (_cas, options) => {
    const { verdict, wakeChannel } = await juger({ level: 'CLOSE', connected: false, wake: 'push', ...options });

    expect(verdict).toMatchObject({ ok: false, code: 'TALKIE_FALLBACK_VOICE' });
    expect(wakeChannel).not.toHaveBeenCalled();
  });

  it.each([
    ['présence masquée', { presenceServed: false }],
    ['paire chiffrée', { directMode: 'e2ee' }],
    ['lien trop faible', { level: 'FRIEND' }],
    ['talkie coupé', { talkieBlocked: true }],
  ])('%s : les gardes passent AVANT le réveil', async (_cas, options) => {
    const { verdict, wakeChannel } = await juger({ level: 'CLOSE', connected: false, wake: 'pushtotalk', ...options } as Options);

    expect(verdict.ok).toBe(false);
    expect(wakeChannel).not.toHaveBeenCalled();
  });

  it('un destinataire connecté reste en direct, sans lire ses jetons', async () => {
    const { verdict, wakeChannel } = await juger({ level: 'CLOSE', wake: 'push' });

    expect(verdict).toEqual({ ok: true });
    expect(wakeChannel).not.toHaveBeenCalled();
  });

  it.each(['apns-not-configured', 'fcm-not-configured', 'push-disabled', 'no-token'] as const)(
    '#17249 — aucun canal ne peut partir (%s) : le repli, et sa cause pour le journal',
    async (miss) => {
      const { verdict } = await juger({ level: 'CLOSE', connected: false, wake: { miss } });

      expect(verdict).toMatchObject({ ok: false, code: 'TALKIE_FALLBACK_VOICE', cause: 'not-connected', wakeMiss: miss });
    },
  );

  it('#17249 — sans jeton (null) ou sur une lecture qui échoue, le repli nomme pourquoi personne n’est réveillé', async () => {
    expect((await juger({ level: 'CLOSE', connected: false, wake: null })).verdict).toMatchObject({ wakeMiss: 'no-token' });
    expect((await juger({ level: 'CLOSE', connected: false, wake: 'throws' })).verdict).toMatchObject({ wakeMiss: 'lookup-failed' });
  });

  it('#17249 — pushs coupés par le destinataire : le repli le dit, sans lire ses jetons', async () => {
    const { verdict, wakeChannel } = await juger({ level: 'CLOSE', connected: false, wake: 'push', notification: { pushEnabled: false } });

    expect(verdict).toMatchObject({ ok: false, code: 'TALKIE_FALLBACK_VOICE', wakeMiss: 'recipient-push-off' });
    expect(wakeChannel).not.toHaveBeenCalled();
  });

  it('#17249 — la cause du réveil manqué ne change rien de ce que voit le client', async () => {
    const [manque, sansRaison] = await Promise.all([
      juger({ level: 'CLOSE', connected: false, wake: { miss: 'apns-not-configured' } }),
      juger({ level: 'CLOSE', connected: false }),
    ]);
    const visible = ({ verdict }: { verdict: { ok: boolean; code?: string; message?: string } }) => ({ code: verdict.code, message: verdict.message });

    expect(visible(manque)).toEqual(visible(sansRaison));
  });

  it('#17144 — un Proche sur l’Android natif 3.1.0, hors ligne : la voix le réveille par push au lieu de se replier', async () => {
    const tokens = { pushToken: {
      findMany: jest.fn(async () => [{ type: 'fcm', platform: 'android', appVersion: '3.1.0', bundleId: 'me.meeshy.app' }]),
      deleteMany: jest.fn(async () => ({ count: 0 })),
    }, userSession: { findMany: jest.fn(async () => []) } };
    const verdict = await judgeTalkie(
      {
        prisma: db({ level: 'CLOSE' }) as unknown as TalkieGateDb,
        now: () => NOW,
        recipientConnected: async () => false,
        presenceServed: async () => true,
        wakeChannel: (userId) => talkieWakeChannel(tokens as never, userId, NOW),
      },
      MOI,
      AUTRE,
      { sealed: false },
    );

    expect(verdict).toEqual({ ok: true, delivery: 'waking', channel: 'push' });
  });

  it('le repli porte le message informatif du porteur', async () => {
    expect((await juger({ level: 'CLOSE', connected: false })).verdict).toMatchObject({ message: TALKIE_FALLBACK_VOICE_MESSAGE });
  });
});

describe('#13949 — le talkie scellé passe dans une paire chiffrée, le clair jamais', () => {
  it.each(['e2ee', 'E2EE', 'mls-futur'])('paire « %s » et voix scellée : la voix passe', async (directMode) => {
    expect((await juger({ level: 'BLOOD', directMode, sealed: true })).verdict).toEqual({ ok: true });
  });

  it('paire chiffrée et voix en clair : refus TALKIE_E2EE_CONVERSATION (fail-closed)', async () => {
    expect((await juger({ level: 'BLOOD', directMode: 'e2ee', sealed: false })).verdict)
      .toMatchObject({ ok: false, code: 'TALKIE_E2EE_CONVERSATION' });
  });

  it('une voix scellée ne contourne ni la loi ni la présence', async () => {
    expect((await juger({ level: 'COMMUNITY', directMode: 'e2ee', sealed: true })).verdict).toMatchObject({ ok: false, code: 'TALKIE_NOT_ALLOWED' });
    expect((await juger({ level: 'BLOOD', directMode: 'e2ee', sealed: true, connected: false })).verdict).toMatchObject({ ok: false, code: 'TALKIE_FALLBACK_VOICE' });
  });

  it('une paire SANS conversation chiffrée refuse une voix scellée : sa clé n’a aucun canal pour voyager', async () => {
    expect((await juger({ level: 'BLOOD', directMode: 'server', sealed: true })).verdict)
      .toMatchObject({ ok: false, code: 'TALKIE_INVALID', cause: 'sealed-without-e2ee' });
  });

  it('le refus d’une voix scellée en paire claire ne passe qu’APRÈS la loi : un inconnu n’apprend rien du chiffrement', async () => {
    expect((await juger({ level: 'COMMUNITY', directMode: 'server', sealed: true })).verdict).toMatchObject({ ok: false, code: 'TALKIE_NOT_ALLOWED' });
  });
});
