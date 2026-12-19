/**
 * QUI VOIT LE MODE DE DÉPLACEMENT de qui (#18742, TEL-06) — la loi commune des états d'appareil
 * (`relations/emitterFeatureAccess.ts`) appliquée à `device.motion` (Sang, ou équipe #16623), avec la
 * coupure globale `User.motionSharingDisabledAt`, PUIS le voile de la position (`bloodLocationVeil`) :
 * le mode dit qu'on se déplace et comment, il suit donc le fantôme global et ciblé comme la position —
 * levé, comme elle, envers un Sang qui a accepté la liste courante (#20361).
 *
 * Le mode est HORS du pacte du Sang : ni défaut actif ni verrou. Seul un accord STOCKÉ par personne l'ouvre
 * (opt-in), et un retrait par personne ferme toujours. Son entrée au pacte attend une décision du porteur.
 */
import { comptesAuMoins, liensStockesAuMoins } from '../friendship';
import { ownersHidingFrom, pointVeilOf, veilAllows } from '../bloodLocation/bloodLocationVeil';
import type { BloodLockDb } from '../relations/bloodLock';
import { emitterFeatureAllowedAmong, type EmitterFeatureDb, type EmitterFeatureParams } from '../relations/emitterFeatureAccess';
import { teamAccountIds, teamPeerCandidates } from '../relations/teamPeers';
import { ACCOUNT_STATE_SELECT, isUsableAccount, type AccountState } from '../relations/usableAccount';

export type MotionDb = EmitterFeatureDb & BloodLockDb;

/** Au-delà, l'éventail s'arrête aux liens les plus proches. */
export const MOTION_AUDIENCE_LIMIT = 500;

/** Le voile de la position appliqué au verdict de la loi, dans le sens demandé. */
async function unveiled(prisma: MotionDb, params: EmitterFeatureParams, allowed: ReadonlySet<string>): Promise<ReadonlySet<string>> {
  if (allowed.size === 0) return allowed;
  if (params.subjectIs === 'target') {
    const veil = await pointVeilOf(prisma, params.subjectId);
    return new Set([...allowed].filter((readerId) => !veil.everyone && veilAllows(veil, readerId)));
  }
  const hiding = await ownersHidingFrom(prisma, params.subjectId, [...allowed]);
  return new Set([...allowed].filter((emitterId) => !hiding.has(emitterId)));
}

/** Les personnes parmi `otherIds` à qui la loi, l'émetteur et son voile ouvrent le mode de déplacement. */
export async function motionAllowedAmong(prisma: MotionDb, params: EmitterFeatureParams): Promise<ReadonlySet<string>> {
  const allowed = await emitterFeatureAllowedAmong(prisma, { feature: 'device.motion', disabledColumn: 'motionSharingDisabledAt' }, params);
  return unveiled(prisma, params, allowed);
}

/**
 * La collecte est-elle FERMÉE ? Coupure globale, ou compte inutilisable. Comme « en appel » (#18753),
 * la coupure ferme pour TOUS : c'est l'équivalent serveur du retrait de
 * l'autorisation Mouvement du système, qu'aucune fonction ne punit (C10).
 */
export async function motionSharingClosed(prisma: Pick<MotionDb, 'user'>, userId: string): Promise<boolean> {
  const row = (await prisma.user.findUnique({ where: { id: userId }, select: { motionSharingDisabledAt: true, ...ACCOUNT_STATE_SELECT } })) as
    | (AccountState & { readonly motionSharingDisabledAt?: Date | null })
    | null;
  return !isUsableAccount(row) || Boolean(row.motionSharingDisabledAt);
}

/** Les CANDIDATS : les Sangs du sujet, et ses collègues s'il est de l'équipe (#16623). */
export async function motionCandidatesOf(prisma: MotionDb, subjectId: string): Promise<readonly string[]> {
  const [linked, team] = await Promise.all([
    comptesAuMoins(prisma, subjectId, 'BLOOD', { limit: MOTION_AUDIENCE_LIMIT }),
    teamPeerCandidates(prisma, subjectId),
  ]);
  return [...new Set([...linked.map((link) => link.id), ...team])].filter((id) => id !== subjectId);
}

/**
 * Ceux qui ont PU voir le mode de `userId`, ou dont il a pu voir le mode : les liens stockés dès Ami (un
 * lien tombé sous Sang y reste) et l'équipe, en entier.
 */
export async function motionFormerPeersOf(prisma: MotionDb, userId: string): Promise<readonly string[]> {
  const [linked, team] = await Promise.all([liensStockesAuMoins(prisma, userId, 'FRIEND'), teamAccountIds(prisma)]);
  return [...new Set([...linked, ...team])].filter((id) => id !== userId);
}
