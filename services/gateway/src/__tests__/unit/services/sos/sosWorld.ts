/**
 * Le monde du SOS (#14148, #21115) : une personne, deux Sangs, un Proche désigné pour l'escalade,
 * un Proche non désigné, un Ami désigné (que la loi refuse), un bloqueur, deux comptes de l'équipe,
 * un cache en mémoire et une horloge qu'on avance.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import type { SosTrigger } from '@meeshy/shared/types/sos';
import { ackSos, endSos, sweepSos, triggerSos, updateSosPosition, type SosPush, type SosRelayDeps } from '../../../../services/sos/sosRelay';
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
  const cache = batteryCacheInMemory();
  let now = T0;
  const nonLivres = new Set<string>();
  const deps: SosRelayDeps = {
    prisma: world.prisma as unknown as PrismaClient,
    cache,
    io: { to: (room: string) => ({ emit: (event: string, data: Record<string, unknown>) => emissions.push({ room, event, data }) }) } as unknown as SosRelayDeps['io'],
    now: () => now,
    push: async (push) => {
      pushes.push(push);
      return !nonLivres.has(push.toUserId);
    },
  };
  const ligne = (userId: string) => world.users.rows.find((r) => r.id === userId)!;
  return {
    deps,
    emissions,
    pushes,
    declencher: (trigger: SosTrigger = {}) => triggerSos(deps, { userId: PERSONNE, trigger }),
    position: (latitude: number, at: number = now) => updateSosPosition(deps, { userId: PERSONNE, position: { latitude, longitude: 2.35, recordedAt: new Date(at).toISOString() } }),
    accuser: (readerId: string, kind: 'seen' | 'coming') => ackSos(deps, { readerId, emitterId: PERSONNE, kind }),
    terminer: () => endSos(deps, PERSONNE),
    balayer: () => sweepSos(deps),
    avancer: (ms: number) => {
      now += ms;
    },
    nonLivreA: (userId: string) => {
      nonLivres.add(userId);
    },
    bloquer: (blockerId: string) => {
      ligne(blockerId).blockedUserIds = [PERSONNE];
    },
    vers: (userId: string) => emissions.filter((e) => e.room === ROOMS.user(userId)),
    evenementsVers: (userId: string) => emissions.filter((e) => e.room === ROOMS.user(userId)).map((e) => e.event),
    poussesA: (userId: string) => pushes.filter((p) => p.toUserId === userId).map((p) => p.kind),
  };
}
