/**
 * Le monde du SOS (#14148, #21115) : une personne, deux Sangs, un Proche désigné pour l'escalade,
 * un Proche non désigné, un Ami désigné (que la loi refuse), un bloqueur, deux comptes de l'équipe,
 * un cache en mémoire et une horloge qu'on avance.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import type { SosTrigger } from '@meeshy/shared/types/sos';
import { ackSos, endSos, sweepSos, triggerSos, updateSosPosition, type SosPush, type SosRelayDeps } from '../../../../services/sos/sosRelay';
import { ownSosState } from '../../../../services/sos/sosRelay';
import { sosEndAllowed, writeSosSettings } from '../../../../services/sos/sosSettings';
import { ADULT_BIRTH, messagingWorld, type CircleLink } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';

export const PERSONNE = '6500000000000000000000e1';
export const SANG = '6500000000000000000000b1';
export const SANG2 = '6500000000000000000000b2';
export const PROCHE = '6500000000000000000000c1';
export const PROCHE_NON_DESIGNE = '6500000000000000000000c2';
export const AMI = '6500000000000000000000f1';
export const BLOQUEUR = '6500000000000000000000d1';
export const ANALYSTE = '6500000000000000000000a1';
export const ADMIN = '6500000000000000000000a2';

export const T0 = Date.parse('2026-12-05T10:00:00.000Z');
export const SEC = 1000;
export const MIN = 60 * SEC;

/** Le cache de la batterie, mais qui HONORE la durée de vie comme Redis, à l'horloge du monde. */
function cacheQuiExpire(clock: () => number) {
  const inner = batteryCacheInMemory();
  const deadlines = new Map<string, number>();
  const alive = (key: string): boolean => {
    const deadline = deadlines.get(key);
    if (deadline === undefined || clock() < deadline) return true;
    inner.entries.delete(key);
    deadlines.delete(key);
    return false;
  };
  const track = (key: string, ttl?: number): void => {
    if (ttl === undefined) deadlines.delete(key);
    else deadlines.set(key, clock() + ttl * 1000);
  };
  return {
    ...inner,
    get: (key: string) => (alive(key) ? inner.get(key) : Promise.resolve(null)),
    getStrict: (key: string) => (alive(key) ? inner.getStrict(key) : Promise.resolve(null)),
    set: async (key: string, value: string, ttl?: number) => {
      await inner.set(key, value, ttl);
      track(key, ttl);
    },
    setnx: async (key: string, value: string, ttl?: number) => {
      alive(key);
      const won = await inner.setnx(key, value, ttl);
      if (won) track(key, ttl);
      return won;
    },
  };
}

type Emission = { readonly room: string; readonly event: string; readonly data: Record<string, unknown> };

const LIENS: readonly CircleLink[] = [
  [PERSONNE, SANG, 'BLOOD'],
  [PERSONNE, SANG2, 'BLOOD'],
  [PERSONNE, PROCHE, 'CLOSE'],
  [PERSONNE, PROCHE_NON_DESIGNE, 'CLOSE'],
  [PERSONNE, AMI, 'FRIEND'],
  [PERSONNE, BLOQUEUR, 'BLOOD'],
];
const ROLE: Readonly<Record<string, string>> = { [ANALYSTE]: 'ANALYST', [ADMIN]: 'ADMIN' };

const ownSosStateOf = (deps: SosRelayDeps) => ownSosState(deps, PERSONNE);

export function monde(options: { readonly role?: string; readonly sansSang?: boolean } = {}) {
  const liens = options.sansSang ? LIENS.filter(([, , level]) => level !== 'BLOOD') : LIENS;
  const world = messagingWorld({
    links: liens,
    users: [PERSONNE, SANG, SANG2, PROCHE, PROCHE_NON_DESIGNE, AMI, BLOQUEUR, ANALYSTE, ADMIN].map((id) => ({
      id,
      birthDate: ADULT_BIRTH,
      role: id === PERSONNE ? (options.role ?? 'USER') : (ROLE[id] ?? 'USER'),
      ...(id === BLOQUEUR ? { blockedUserIds: [PERSONNE] } : {}),
      ...(id === PERSONNE ? { sosEscalationUserIds: [PROCHE, AMI] } : {}),
    })),
  });
  const emissions: Emission[] = [];
  const pushes: SosPush[] = [];
  let now = T0;
  const cache = cacheQuiExpire(() => now);
  const nonLivres = new Set<string>();
  const enSuspens = new Map<string, Promise<void>>();
  const pendantLePush: Array<(push: SosPush) => Promise<void>> = [];
  const deps: SosRelayDeps = {
    prisma: world.prisma as unknown as PrismaClient,
    cache,
    io: { to: (room: string) => ({ emit: (event: string, data: Record<string, unknown>) => emissions.push({ room, event, data }) }) } as unknown as SosRelayDeps['io'],
    now: () => now,
    push: async (push) => {
      pushes.push(push);
      const hook = pendantLePush.shift();
      if (hook) await hook(push);
      await enSuspens.get(push.toUserId);
      return !nonLivres.has(push.toUserId);
    },
  };
  const ligne = (userId: string) => world.users.rows.find((r) => r.id === userId)!;
  const reglages = {
    user: {
      ...world.users,
      update: async (args: { where: { id: string }; data: Record<string, unknown>; select?: Record<string, unknown> }) => {
        Object.assign(ligne(args.where.id), args.data);
        return world.users.findUnique({ where: { id: args.where.id }, ...(args.select ? { select: args.select } : {}) });
      },
    },
  };
  return {
    deps,
    emissions,
    pushes,
    declencher: (trigger: SosTrigger = {}) => triggerSos(deps, { userId: PERSONNE, trigger }),
    position: (latitude: number, at: number = now) => updateSosPosition(deps, { userId: PERSONNE, position: { latitude, longitude: 2.35, recordedAt: new Date(at).toISOString() } }),
    accuser: (readerId: string, kind: 'seen' | 'coming') => ackSos(deps, { readerId, emitterId: PERSONNE, kind }),
    terminer: () => endSos(deps, PERSONNE),
    balayer: () => sweepSos(deps),
    regler: (update: Parameters<typeof writeSosSettings>[1]['update']) => writeSosSettings(reglages as unknown as PrismaClient, { userId: PERSONNE, update, sosLive: async () => (await ownSosStateOf(deps)) !== null }),
    finAutorisee: (code?: string) => sosEndAllowed(reglages as unknown as PrismaClient, { userId: PERSONNE, code }),
    /** Au prochain push, fait `run` AVANT que le push ne rende la main (la fin pendant la boucle d'alerte). */
    auProchainPush: (run: (push: SosPush) => Promise<void>) => {
      pendantLePush.push(run);
    },

    avancer: (ms: number) => {
      now += ms;
    },
    nonLivreA: (userId: string) => {
      nonLivres.add(userId);
    },
    livreA: (userId: string) => {
      nonLivres.delete(userId);
    },
    /** Le fournisseur de push ne répond plus pour `userId`, jusqu'à l'appel de la fonction rendue. */
    suspendre: (userId: string): (() => void) => {
      let reprendre: () => void = () => undefined;
      enSuspens.set(userId, new Promise<void>((resolve) => {
        reprendre = resolve;
      }));
      return () => {
        enSuspens.delete(userId);
        reprendre();
      };
    },
    /** Les pushs suspendus ne répondront jamais (la passerelle s'est arrêtée) ; les suivants repartent normalement. */
    oublierLesSuspens: () => {
      enSuspens.clear();
    },
    bloquer: (blockerId: string) => {
      ligne(blockerId).blockedUserIds = [PERSONNE];
    },
    vers: (userId: string) => emissions.filter((e) => e.room === ROOMS.user(userId)),
    evenementsVers: (userId: string) => emissions.filter((e) => e.room === ROOMS.user(userId)).map((e) => e.event),
    poussesA: (userId: string) => pushes.filter((p) => p.toUserId === userId).map((p) => p.kind),
  };
}
