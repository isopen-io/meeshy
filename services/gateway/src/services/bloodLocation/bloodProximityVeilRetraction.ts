/**
 * LE FANTÔME EFFACE CE QUE L'ALERTE DE PROXIMITÉ AVAIT DIT (#20697). Une alerte « X est tout près »
 * disait où se trouvait X : quand X se met en fantôme, global ou ciblé, elle quitte la cloche de
 * chaque lecteur que le fantôme MASQUE désormais (`ownersHidingFrom`, la loi unique du voile, qui
 * épargne un Sang pour qui X a donné l'accord au palier). En fantôme global, les candidats sont les
 * lecteurs à qui X partage la proximité (aucune alerte ne part ailleurs) ; en fantôme ciblé, la
 * seule personne visée.
 *
 * Le fantôme est posé avant : un retrait en panne n'annule jamais le geste, il est journalisé, et
 * l'alerte tombe au plus tard à son échéance (2 h).
 */
import { relationConsentCounterpartsOf } from '../relations/relationConsent';
import { ownersHidingFrom } from './bloodLocationVeil';
import type { BloodLocationDeps } from './bloodLocationTypes';

const CANDIDATES_LIMIT = 500;

type VeilRetractionDeps = Pick<BloodLocationDeps, 'prisma' | 'retractProximityNotices' | 'report'>;

export async function retractProximityNoticesVeiledBy(
  deps: VeilRetractionDeps,
  params: { readonly ownerId: string; readonly readerId?: string },
): Promise<void> {
  try {
    const readers = params.readerId !== undefined
      ? [params.readerId]
      : await relationConsentCounterpartsOf(deps.prisma, { subjectId: params.ownerId, subjectIs: 'target', features: ['location.proximity'], limit: CANDIDATES_LIMIT });
    if (readers.length >= CANDIDATES_LIMIT) deps.report?.(new Error(`blood proximity veil retraction: ${CANDIDATES_LIMIT} candidates reached, the rest wait for expiry`));
    for (const otherId of readers) {
      const hiding = await ownersHidingFrom(deps.prisma, otherId, [params.ownerId]);
      if (hiding.has(params.ownerId)) await deps.retractProximityNotices({ kind: 'at', ownerId: params.ownerId, readerId: otherId });
    }
  } catch (error) {
    deps.report?.(error);
  }
}
