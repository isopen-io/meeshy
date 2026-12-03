/**
 * QUI VOIT LA DISTANCE de qui (#18752, PRX-01) — aucune loi propre : la distance DÉRIVE de la position du
 * Sang et n'en apprend rien de plus. `lecteur` reçoit sa distance à `autre` quand, au même instant :
 *
 * - la position de `autre` lui est OUVERTE, exactement comme la carte (`bloodPositionOpenTo` : drapeau,
 *   loi `location.history` — niveau, blocage, âge, compte utilisable, équipe #16623 —, consentement relu
 *   en base, fantôme global et ciblé) et il ne l'a pas coupée en réception (`bloodLocationMutedBy`) ;
 * - SA position est ouverte à `autre`, coupure de réception de `autre` mise à part : la distance se
 *   partage quand les deux positions se partagent. Qui se cache d'un Sang, ou lui retire sa position, perd
 *   aussi la distance à lui ; une coupure de RÉCEPTION, elle, ne prive que celui qui l'a posée, et rien
 *   n'en part vers l'autre ;
 * - les DEUX points sont frais (`BLOOD_DISTANCE_CONFIG.freshMinutes`, la fraîcheur de la proximité),
 *   vraisemblables, et chacun visible de l'autre (`pointVisibleTo`) — un point rangé sous un fantôme ciblé
 *   ne sert jamais à celui qu'il masquait ;
 * - l'arrondi (`servedBloodDistance`) accepte la mesure, incertitude cumulée comprise.
 */
import { BLOOD_DISTANCE_CONFIG, type BloodDistanceState } from '@meeshy/shared/types/blood-distance';
import { greatCircleMeters, servedBloodDistance } from '@meeshy/shared/utils/blood-distance';
import { comptesAuMoins, liensStockesAuMoins } from '../friendship';
import { teamAccountIds, teamPeerCandidates } from '../relations/teamPeers';
import { bloodPositionOpenTo } from '../bloodLocation/bloodLocationMap';
import { bloodLocationMutedBy } from '../bloodLocation/bloodLocationMute';
import { openPoint, pointVisibleTo, type SealedPoint } from '../bloodLocation/bloodLocationSeal';
import type { BloodLocationDeps } from '../bloodLocation/bloodLocationTypes';

const MINUTE_MS = 60_000;

type FreshPoint = { readonly point: SealedPoint; readonly recordedAt: number };

/** Le dernier point frais et vraisemblable de `ownerId`, ou `null`. */
async function freshPointOf(deps: BloodLocationDeps, ownerId: string): Promise<FreshPoint | null> {
  const now = deps.now();
  const row = await deps.prisma.bloodLocationPoint.findFirst({
    where: { ownerId, recordedAt: { gte: new Date(now - BLOOD_DISTANCE_CONFIG.freshMinutes * MINUTE_MS) }, expiresAt: { gt: new Date(now) } },
    orderBy: { recordedAt: 'desc' },
    select: { sealed: true, recordedAt: true },
  });
  const point = row ? openPoint(ownerId, row.sealed) : null;
  return row && point && point.implausible !== true ? { point, recordedAt: row.recordedAt.getTime() } : null;
}

/** Ce que chacun des deux reçoit de l'autre : son état, ou `null`. */
export type PairDistances = Readonly<Record<string, BloodDistanceState | null>>;

/** Juge la paire dans les deux sens et calcule la distance servie. Une lecture qui échoue LÈVE. */
export async function judgeBloodDistancePair(deps: BloodLocationDeps, a: string, b: string): Promise<PairDistances> {
  const none: PairDistances = { [a]: null, [b]: null };
  if (a === b) return none;
  const [pa, pb] = await Promise.all([freshPointOf(deps, a), freshPointOf(deps, b)]);
  if (!pa || !pb || !pointVisibleTo(pb.point, a) || !pointVisibleTo(pa.point, b)) return none;
  const [aReadsB, bReadsA] = await Promise.all([bloodPositionOpenTo(deps, a, [b]), bloodPositionOpenTo(deps, b, [a])]);
  if (!aReadsB.has(b) || !bReadsA.has(a)) return none;
  const distance = servedBloodDistance({ meters: greatCircleMeters(pa.point, pb.point), uncertaintyMeters: (pa.point.accuracy ?? 0) + (pb.point.accuracy ?? 0) });
  if (!distance) return none;
  const measured = Math.min(pa.recordedAt, pb.recordedAt);
  const dates = { measuredAt: new Date(measured).toISOString(), expiresAt: new Date(measured + BLOOD_DISTANCE_CONFIG.freshMinutes * MINUTE_MS).toISOString() };
  const [aMuted, bMuted] = await Promise.all([bloodLocationMutedBy(deps.prisma, a, [b]), bloodLocationMutedBy(deps.prisma, b, [a])]);
  return {
    [a]: aMuted.has(b) ? null : { userId: b, distance, ...dates },
    [b]: bMuted.has(a) ? null : { userId: a, distance, ...dates },
  };
}

/** Les pairs possibles d'un compte : ses Sangs (bornés) et ses collègues de l'équipe, admis par le drapeau. */
export async function bloodDistancePeersOf(deps: BloodLocationDeps, userId: string): Promise<readonly string[]> {
  const [linked, team] = await Promise.all([
    comptesAuMoins(deps.prisma, userId, 'BLOOD', { limit: BLOOD_DISTANCE_CONFIG.peerLimit }),
    teamPeerCandidates(deps.prisma, userId),
  ]);
  return [...new Set([...linked.map((account) => account.id), ...team])].filter((id) => id !== userId && deps.enabledFor(id));
}

/** Ceux avec qui une distance a PU être servie : les liens stockés dès Ami et l'équipe entière. */
export async function bloodDistanceFormerPeersOf(deps: BloodLocationDeps, userId: string): Promise<readonly string[]> {
  const [linked, team] = await Promise.all([liensStockesAuMoins(deps.prisma, userId, 'FRIEND'), teamAccountIds(deps.prisma)]);
  return [...new Set([...linked, ...team])].filter((id) => id !== userId);
}
