/**
 * QUI VOIT « DISPO POUR UN APPEL » de qui (#18743, TEL-07) — la loi commune des états d'appareil
 * (`relations/emitterFeatureAccess.ts`) appliquée à `presence.callAvailability` : dès Ami, servi par DÉFAUT
 * (le geste de la pose vaut accord), chacun excluable (`callAvailabilityShared` : `false` exclut) ; ni pacte
 * ni verrou du Sang ; l'équipe (ANALYST+) entre elle au niveau Sang (#16623) ; le blocage ferme.
 *
 * Son interrupteur global est le MODE FANTÔME (`User.locationGhostAt`, #19203), jugé comme une COUPURE :
 * fantôme, rien n'est servi, sauf au Sang qui tient le verrou et que la protection C7 n'écarte pas
 * (#25222, juge unique `globalGhostSparedAmong`) ; un juge qui ne conclut pas n'épargne personne.
 */
import { globalGhostSparedAmong } from '../bloodLocation/bloodLocationVeil';
import { emitterFeatureAllowedAmong, type EmitterFeatureDb, type EmitterFeatureParams, type EmitterSwitch } from '../relations/emitterFeatureAccess';

export type CallAvailabilityDb = EmitterFeatureDb;

const GHOST_SWITCH: EmitterSwitch = {
  select: { locationGhostAt: true },
  off: (row) => (row.locationGhostAt ?? null) !== null,
  nature: 'cut',
  spared: (prisma, params) =>
    globalGhostSparedAmong(prisma, { subjectId: params.subjectId, subjectIs: params.subjectIs === 'target' ? 'owner' : 'reader', otherIds: params.otherIds }),
};

/** Les personnes parmi `otherIds` à qui la loi, l'exclusion par personne et le mode fantôme (hors Sang au verrou) ouvrent le statut. */
export function callAvailabilityAllowedAmong(prisma: CallAvailabilityDb, params: EmitterFeatureParams): Promise<ReadonlySet<string>> {
  return emitterFeatureAllowedAmong(prisma, { feature: 'presence.callAvailability', emitterSwitch: GHOST_SWITCH }, params);
}
