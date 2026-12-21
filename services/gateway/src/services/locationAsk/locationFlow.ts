/**
 * QUAND LA POSITION D'UN ÉMETTEUR PEUT-ELLE ATTEINDRE UN LECTEUR ? — la porte unique de « Tu es
 * où ? » (#23174), relue à la demande, à la réponse et à CHAQUE lecture de la carte.
 *
 * - la loi `location.temporary` (dès Ami, sans blocage, sans bouclier des mineurs, deux comptes
 *   utilisables) par `pairAccessAmong`, le site unique ; le consentement de la loi est réputé
 *   accordé, puisque la réponse « Oui » EST le consentement ;
 * - le fantôme global de l'émetteur (`User.locationGhostAt`), qui n'atteint pas le Sang qui tient le
 *   verrou et que la protection C7 n'écarte pas (#25222, juge unique `globalGhostSparedAmong`) ; le
 *   juge est lu sans condition sur le fantôme, pour qu'un lecteur hors verrou ne distingue pas
 *   « en fantôme » de « m'exclut » au nombre de lectures ;
 * - son exclusion de CE lecteur (`RelationFeatureSetting.locationWithdrawnAt`).
 *
 * `closed` : la loi refuse — la paire n'a rien à se dire. `excluded` : la loi ouvre mais l'émetteur
 * ne livre pas — l'appelant ne le trahit jamais. `flows` : la position peut partir.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { globalGhostSparedAmong, type VeilDb } from '../bloodLocation/bloodLocationVeil';
import { pairAccessAmong, type PairAccessDb } from '../relations/pairAccess';

export type LocationFlowDb = PairAccessDb & VeilDb & Pick<PrismaClient, 'relationFeatureSetting'>;
export type LocationFlow = 'flows' | 'excluded' | 'closed';

type FlowParams = {
  /** La personne commune ; `subjectIs` dit si elle ÉMET la position ou si elle la LIT. */
  readonly subjectId: string;
  readonly subjectIs: 'emitter' | 'reader';
  readonly otherIds: readonly string[];
  readonly now: Date;
};

export async function locationFlowAmong(prisma: LocationFlowDb, params: FlowParams): Promise<ReadonlyMap<string, LocationFlow>> {
  const subjectId = params.subjectId.toLowerCase();
  const otherIds = [...new Set(params.otherIds.map((other) => other.toLowerCase()))].filter((other) => other !== subjectId);
  if (otherIds.length === 0) return new Map();
  const emitterIds = params.subjectIs === 'emitter' ? [subjectId] : otherIds;
  const pairWhere = params.subjectIs === 'emitter' ? { ownerId: subjectId, otherId: { in: otherIds } } : { ownerId: { in: otherIds }, otherId: subjectId };
  const [law, emitters, withdrawals, spared] = await Promise.all([
    pairAccessAmong(prisma, {
      feature: 'location.temporary',
      subjectId,
      otherIds,
      subjectIs: params.subjectIs === 'reader' ? 'viewer' : 'target',
      now: params.now,
      consentOf: () => 'granted',
    }),
    prisma.user.findMany({ where: { id: { in: emitterIds } }, select: { id: true, locationGhostAt: true } }),
    prisma.relationFeatureSetting.findMany({ where: { ...pairWhere, locationWithdrawnAt: { not: null } }, select: { ownerId: true, otherId: true } }),
    globalGhostSparedAmong(prisma, { subjectId, subjectIs: params.subjectIs === 'emitter' ? 'owner' : 'reader', otherIds }),
  ]);
  const ghosts = new Set(emitters.filter((emitter) => emitter.locationGhostAt != null).map((emitter) => emitter.id.toLowerCase()));
  const excluded = new Set(withdrawals.map((row) => (params.subjectIs === 'emitter' ? row.otherId : row.ownerId).toLowerCase()));
  return new Map(
    otherIds.map((other): [string, LocationFlow] => {
      if (law.get(other)?.allowed !== true) return [other, 'closed'];
      const emitterId = params.subjectIs === 'emitter' ? subjectId : other;
      const ghosted = ghosts.has(emitterId) && !spared.has(other);
      return [other, ghosted || excluded.has(other) ? 'excluded' : 'flows'];
    }),
  );
}

/** Le verdict pour UNE paire orientée. */
export async function locationFlowOf(prisma: LocationFlowDb, pair: { readonly emitterId: string; readonly readerId: string; readonly now: Date }): Promise<LocationFlow> {
  const verdicts = await locationFlowAmong(prisma, { subjectId: pair.emitterId, subjectIs: 'emitter', otherIds: [pair.readerId], now: pair.now });
  return verdicts.get(pair.readerId.toLowerCase()) ?? 'closed';
}
