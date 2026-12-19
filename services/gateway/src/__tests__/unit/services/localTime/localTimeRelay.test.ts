/**
 * L'HEURE LOCALE (#18739, TEL-03) — l'appareil rapporte son fuseau ; chaque Ami, Proche ou Sang autorisé
 * le lit au rattrapage et le reçoit en direct quand il change, l'annonce seulement quand il est en
 * conversation avec l'émetteur. La coupure, un lien baissé, un blocage ou un compte parti l'effacent —
 * et seulement chez qui l'avait reçu. Rien vers un lecteur que la loi refuse.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { relationPairKey } from '@meeshy/shared/types/relation';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  localTimeSnapshotFor,
  reconcileLocalTimeOfAccount,
  refreshLocalTimeAudience,
  refreshLocalTimeBetween,
  reportLocalTime,
  type LocalTimeRelayDeps,
} from '../../../../services/localTime/localTimeRelay';
import { ADULT_BIRTH, messagingWorld, type CircleLink } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';

const PERSONNE = '6400000000000000000000e1';
const AMI = '6400000000000000000000f1';
const SANG = '6400000000000000000000b1';
const CONNAISSANCE = '6400000000000000000000c9';
const BLOQUEUR = '6400000000000000000000d1';
const INCONNU = '6400000000000000000000d9';
const ANALYSTE = '6400000000000000000000a1';
const ADMIN = '6400000000000000000000a2';

type Emission = { readonly room: string; readonly event: string; readonly data: Record<string, unknown> };

const LIENS: readonly CircleLink[] = [
  [PERSONNE, AMI, 'FRIEND'],
  [PERSONNE, SANG, 'BLOOD'],
  [PERSONNE, CONNAISSANCE, 'ACQUAINTANCE'],
  [PERSONNE, BLOQUEUR, 'FRIEND'],
];
const ROLE: Readonly<Record<string, string>> = { [ANALYSTE]: 'ANALYST', [ADMIN]: 'ADMIN' };

function monde(options: { readonly role?: string; readonly fuseau?: string | null; readonly coupee?: boolean; readonly enConversation?: readonly string[]; readonly liens?: readonly CircleLink[] } = {}) {
  const world = messagingWorld({
    links: options.liens ?? LIENS,
    users: [PERSONNE, AMI, SANG, CONNAISSANCE, BLOQUEUR, INCONNU, ANALYSTE, ADMIN].map((id) => ({
      id,
      birthDate: ADULT_BIRTH,
      role: id === PERSONNE ? (options.role ?? 'USER') : (ROLE[id] ?? 'USER'),
      ...(id === BLOQUEUR ? { blockedUserIds: [PERSONNE] } : {}),
      ...(id === PERSONNE && options.fuseau !== undefined ? { deviceTimeZone: options.fuseau } : {}),
      ...(id === PERSONNE && options.coupee ? { localTimeSharingDisabledAt: new Date('2026-11-01T00:00:00.000Z') } : {}),
    })),
  });
  const users = world.prisma.user as unknown as { updateMany: (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => Promise<unknown> };
  const prisma = {
    ...world.prisma,
    user: { ...world.prisma.user, update: async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => users.updateMany(args) },
  } as unknown as PrismaClient;
  const emissions: Emission[] = [];
  const conversing = new Set(options.enConversation ?? []);
  const pendant: { geste?: () => Promise<void>; enCours?: Promise<void> } = {};
  const deps: LocalTimeRelayDeps = {
    prisma,
    cache: batteryCacheInMemory(),
    io: { to: (room: string) => ({ emit: (event: string, data: Record<string, unknown>) => emissions.push({ room, event, data }) }) } as unknown as LocalTimeRelayDeps['io'],
    now: () => Date.parse('2026-11-30T10:00:00.000Z'),
    context: async ({ readerIds }) => {
      const geste = pendant.geste;
      pendant.geste = undefined;
      if (geste) {
        pendant.enCours = geste();
        // Laisse au geste le temps d'aboutir s'il le PEUT : sans verrou, il passe entre le jugement et l'envoi.
        await Promise.race([pendant.enCours, new Promise((resolve) => setTimeout(resolve, 30))]);
      }
      return new Map(readerIds.map((id) => [id, { roomOpen: conversing.has(id), lastExchangeAt: null, awaitingReply: false }]));
    },
  };
  const row = (id: string) => world.users.rows.find((r) => r.id === id) as Record<string, unknown>;
  return {
    deps,
    pendant,
    emissions,
    row,
    rapporter: (timeZone: string) => reportLocalTime(deps, { userId: PERSONNE, timeZone }),
    vers: (event: string) => emissions.filter((e) => e.event === event).map((e) => e.room),
    oublier: () => emissions.splice(0),
    lier: async (otherId: string, level: CircleLink[2]) => {
      const relations = world.prisma.userRelation as unknown as { updateMany: (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => Promise<{ count: number }>; create: (args: { data: Record<string, unknown> }) => Promise<unknown> };
      const key = relationPairKey(PERSONNE, otherId);
      const { count } = await relations.updateMany({ where: key, data: { grantedByLow: level, grantedByHigh: level } });
      if (count === 0) await relations.create({ data: { ...key, grantedByLow: level, grantedByHigh: level, transitions: [], updatedAt: new Date() } });
    },
  };
}

const room = ROOMS.user;

describe('le rapport du fuseau (#18739)', () => {
  it('range la forme canonique, et un fuseau illisible ne range rien', async () => {
    const m = monde();
    expect(await m.rapporter('europe/paris')).toBe('Europe/Paris');
    expect(m.row(PERSONNE).deviceTimeZone).toBe('Europe/Paris');
    expect(await m.rapporter('GMT+2')).toBeNull();
    expect(m.row(PERSONNE).deviceTimeZone).toBe('Europe/Paris');
  });

  it('un changement part vers Amis et Sangs, jamais vers une Connaissance, un bloqueur ou un inconnu', async () => {
    const m = monde({ fuseau: 'Europe/Paris' });
    await m.rapporter('Asia/Tokyo');
    const servis = m.vers(SERVER_EVENTS.LOCAL_TIME_UPDATED);
    expect(new Set(servis)).toEqual(new Set([room(AMI), room(SANG)]));
    expect(m.emissions[0]?.data).toEqual({ userId: PERSONNE, state: { userId: PERSONNE, timeZone: 'Asia/Tokyo' } });
  });

  it('l\'annonce (SyncPill) n\'accompagne le changement que chez qui est en conversation avec l\'émetteur', async () => {
    const m = monde({ fuseau: 'Europe/Paris', enConversation: [SANG] });
    await m.rapporter('Asia/Tokyo');
    const sang = m.emissions.find((e) => e.room === room(SANG));
    const ami = m.emissions.find((e) => e.room === room(AMI));
    expect(sang?.data.announcement).toEqual({ kind: 'changed', at: '2026-11-30T10:00:00.000Z' });
    expect(ami?.data.announcement).toBeUndefined();
  });

  it('le même fuseau rapporté deux fois n\'envoie rien ; le premier rapport sert sans annonce', async () => {
    const m = monde({ enConversation: [SANG] });
    await m.rapporter('Asia/Tokyo');
    expect(m.emissions.every((e) => e.data.announcement === undefined)).toBe(true);
    m.oublier();
    await m.rapporter('Asia/Tokyo');
    expect(m.emissions).toEqual([]);
  });

  it('coupé, le fuseau se range mais ne part vers personne', async () => {
    const m = monde({ fuseau: 'Europe/Paris', coupee: true });
    await m.rapporter('Asia/Tokyo');
    expect(m.emissions).toEqual([]);
  });
});

describe('le rattrapage d\'un lecteur (#18739)', () => {
  it('un Ami lit le fuseau ; une Connaissance, un bloqueur, un inconnu ne lisent rien', async () => {
    const m = monde({ fuseau: 'Asia/Tokyo' });
    expect((await localTimeSnapshotFor(m.deps, AMI)).items).toEqual([{ userId: PERSONNE, timeZone: 'Asia/Tokyo' }]);
    for (const lecteur of [CONNAISSANCE, BLOQUEUR, INCONNU]) {
      expect((await localTimeSnapshotFor(m.deps, lecteur)).items).toEqual([]);
    }
  });

  it('coupé ou jamais rapporté : rien, pas même une entrée vide', async () => {
    expect((await localTimeSnapshotFor(monde({ fuseau: 'Asia/Tokyo', coupee: true }).deps, AMI)).items).toEqual([]);
    expect((await localTimeSnapshotFor(monde().deps, AMI)).items).toEqual([]);
  });

  it('entre deux comptes de l\'équipe (ANALYST et au-dessus), sans lien, l\'heure se voit (#16623) ; un administrateur face à un utilisateur : rien', async () => {
    const equipe = monde({ role: 'ADMIN', fuseau: 'Asia/Tokyo', liens: [] });
    expect((await localTimeSnapshotFor(equipe.deps, ANALYSTE)).items).toEqual([{ userId: PERSONNE, timeZone: 'Asia/Tokyo' }]);
    const ordinaire = monde({ fuseau: 'Asia/Tokyo', liens: [] });
    expect((await localTimeSnapshotFor(ordinaire.deps, ADMIN)).items).toEqual([]);
  });
});

describe('l\'effacement (#18739)', () => {
  it('couper efface chez tous ceux qui l\'avaient reçu, et seulement chez eux', async () => {
    const m = monde({ fuseau: 'Asia/Tokyo' });
    await localTimeSnapshotFor(m.deps, AMI);
    m.row(PERSONNE).localTimeSharingDisabledAt = new Date();
    m.oublier();
    await refreshLocalTimeAudience(m.deps, PERSONNE);
    expect(m.vers(SERVER_EVENTS.LOCAL_TIME_CLEARED)).toEqual([room(AMI)]);
  });

  it('un fuseau reçu en DIRECT s\'efface aussi à la coupure : l\'envoi range le lecteur', async () => {
    const m = monde({ fuseau: 'Europe/Paris' });
    await m.rapporter('Asia/Tokyo');
    m.row(PERSONNE).localTimeSharingDisabledAt = new Date();
    m.oublier();
    await refreshLocalTimeAudience(m.deps, PERSONNE);
    expect(new Set(m.vers(SERVER_EVENTS.LOCAL_TIME_CLEARED))).toEqual(new Set([room(AMI), room(SANG)]));
  });

  it('rouvrir renvoie l\'heure à l\'audience', async () => {
    const m = monde({ fuseau: 'Asia/Tokyo', coupee: true });
    m.row(PERSONNE).localTimeSharingDisabledAt = null;
    await refreshLocalTimeAudience(m.deps, PERSONNE);
    expect(new Set(m.vers(SERVER_EVENTS.LOCAL_TIME_UPDATED))).toEqual(new Set([room(AMI), room(SANG)]));
  });

  it('un Ami redescendu à Connaissance perd l\'heure ; qui ne l\'a jamais reçue n\'apprend rien', async () => {
    const m = monde({ fuseau: 'Asia/Tokyo' });
    await localTimeSnapshotFor(m.deps, AMI);
    await m.lier(AMI, 'ACQUAINTANCE');
    await m.lier(SANG, 'ACQUAINTANCE');
    m.oublier();
    await refreshLocalTimeBetween(m.deps, { userA: PERSONNE, userB: AMI });
    await refreshLocalTimeBetween(m.deps, { userA: PERSONNE, userB: SANG });
    expect(m.vers(SERVER_EVENTS.LOCAL_TIME_CLEARED)).toEqual([room(AMI)]);
  });

  it('un lien monté à Ami reçoit l\'heure', async () => {
    const m = monde({ fuseau: 'Asia/Tokyo' });
    await m.lier(CONNAISSANCE, 'FRIEND');
    await refreshLocalTimeBetween(m.deps, { userA: PERSONNE, userB: CONNAISSANCE });
    expect(m.vers(SERVER_EVENTS.LOCAL_TIME_UPDATED)).toEqual([room(CONNAISSANCE)]);
  });

  it('un compte parti efface son heure chez ses lecteurs', async () => {
    const m = monde({ fuseau: 'Asia/Tokyo' });
    await localTimeSnapshotFor(m.deps, AMI);
    Object.assign(m.row(PERSONNE), { isActive: false, deletedAt: new Date() });
    m.oublier();
    await reconcileLocalTimeOfAccount(m.deps, PERSONNE);
    expect(m.vers(SERVER_EVENTS.LOCAL_TIME_CLEARED)).toEqual([room(AMI)]);
  });

  it('un lien baissé PENDANT l\'envoi d\'un changement : l\'ex-Ami finit effacé et hors du registre (audit #18739)', async () => {
    const m = monde({ fuseau: 'Europe/Paris', enConversation: [AMI] });
    m.pendant.geste = async () => {
      await m.lier(AMI, 'ACQUAINTANCE');
      await refreshLocalTimeBetween(m.deps, { userA: PERSONNE, userB: AMI });
    };
    await m.rapporter('Asia/Tokyo');
    await m.pendant.enCours;
    const versAmi = m.emissions.filter((e) => e.room === room(AMI)).map((e) => e.event);
    expect(versAmi.at(-1)).toBe(SERVER_EVENTS.LOCAL_TIME_CLEARED);
    expect(await m.deps.cache.members(`ltime:served:${PERSONNE}`)).not.toContain(AMI);
  });

  it('un Ami qui n\'a JAMAIS reçu de fuseau n\'apprend rien quand on le baisse (audit #18739)', async () => {
    const m = monde();
    expect((await localTimeSnapshotFor(m.deps, AMI)).items).toEqual([]);
    await m.lier(AMI, 'ACQUAINTANCE');
    await refreshLocalTimeBetween(m.deps, { userA: PERSONNE, userB: AMI });
    expect(m.emissions).toEqual([]);
  });

  it('une seule annonce de changement par heure : un appareil qui alterne deux fuseaux ne harcèle pas', async () => {
    const m = monde({ fuseau: 'Europe/Paris', enConversation: [SANG] });
    await m.rapporter('Asia/Tokyo');
    await m.rapporter('Europe/Paris');
    const annonces = m.emissions.filter((e) => e.room === room(SANG) && e.data.announcement !== undefined);
    expect(annonces).toHaveLength(1);
    expect(m.emissions.filter((e) => e.room === room(SANG))).toHaveLength(2);
  });
});
