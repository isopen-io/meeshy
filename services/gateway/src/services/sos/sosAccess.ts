/**
 * QUI REÇOIT LE SOS de qui (#14148, #21115) — la loi des cercles, et rien d'autre : `safety.sos`
 * (Sang, ou équipe #16623) pour l'alerte directe, `safety.sos.escalation` (Proche) pour les seules
 * personnes que l'émetteur a DÉSIGNÉES. Aucun consentement stocké : déclencher EST l'accord, et le
 * mode fantôme ne coupe pas ce que la personne déclenche elle-même. Le blocage, un compte désactivé
 * ou supprimé, et le bouclier des mineurs restent entiers (`pairAccessAmong`).
 */
import type { SosVia } from '@meeshy/shared/types/sos';
import { batteryCandidatesOf, type BatteryDb } from '../battery/batteryAccess';
import { pairAccessAmong } from '../relations/pairAccess';

export type SosDb = BatteryDb;

const allowedAmong = async (prisma: SosDb, params: { readonly feature: 'safety.sos' | 'safety.sos.escalation'; readonly emitterId: string; readonly otherIds: readonly string[]; readonly now: Date }): Promise<ReadonlySet<string>> => {
  if (params.otherIds.length === 0) return new Set();
  const law = await pairAccessAmong(prisma, { feature: params.feature, subjectId: params.emitterId, otherIds: params.otherIds, subjectIs: 'target', now: params.now });
  return new Set(params.otherIds.filter((otherId) => law.get(otherId)?.allowed === true));
};

/** Les Proches DÉSIGNÉS par l'émetteur pour l'escalade, tels que rangés (aucun par défaut). */
export async function designatedEscalationOf(prisma: SosDb, emitterId: string): Promise<readonly string[]> {
  const row = (await prisma.user.findUnique({ where: { id: emitterId }, select: { sosEscalationUserIds: true } })) as { readonly sosEscalationUserIds?: readonly string[] | null } | null;
  return [...new Set(row?.sosEscalationUserIds ?? [])].filter((otherId) => otherId !== emitterId);
}

/** Les Sangs (et collègues de l'équipe) à qui la loi ouvre le SOS direct. */
export async function sosBloodAudience(prisma: SosDb, emitterId: string, now: Date): Promise<ReadonlySet<string>> {
  return allowedAmong(prisma, { feature: 'safety.sos', emitterId, otherIds: await batteryCandidatesOf(prisma, emitterId), now });
}

/** Les Proches désignés à qui la loi ouvre l'escalade. */
export async function sosEscalationAudience(prisma: SosDb, emitterId: string, now: Date): Promise<ReadonlySet<string>> {
  return allowedAmong(prisma, { feature: 'safety.sos.escalation', emitterId, otherIds: await designatedEscalationOf(prisma, emitterId), now });
}

/** L'audience entière d'un SOS, lecteur → chemin. Un Sang désigné reste servi comme Sang. */
export async function sosAudience(prisma: SosDb, params: { readonly emitterId: string; readonly escalated: boolean; readonly now: Date }): Promise<ReadonlyMap<string, SosVia>> {
  const [blood, escalation] = await Promise.all([
    sosBloodAudience(prisma, params.emitterId, params.now),
    params.escalated ? sosEscalationAudience(prisma, params.emitterId, params.now) : Promise.resolve(new Set<string>()),
  ]);
  return new Map<string, SosVia>([...[...escalation].map((readerId) => [readerId, 'escalation'] as const), ...[...blood].map((readerId) => [readerId, 'blood'] as const)]);
}
