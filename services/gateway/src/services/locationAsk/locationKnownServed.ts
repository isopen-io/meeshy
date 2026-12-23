/**
 * Ce que la carte de `GET /relations/locations?include=known` sert de la dernière position connue
 * (#23174) : la loi de chaque paire est RELUE à chaque lecture (`locationFlow.ts`). Une position que
 * la paire ne peut plus porter — relation passée sous Ami, blocage, compte parti, fantôme, exclusion
 * — n'est pas servie ET s'efface : aucun crochet n'a besoin d'exister sur chacun de ces gestes.
 * Une lecture de la loi qui échoue LÈVE : rien n'est servi, rien n'est effacé sur la foi d'une panne.
 *
 * La relecture n'est qu'un FILET : une loi fermée puis rouverte avant la lecture suivante ferait
 * revenir une position que la fermeture devait effacer. L'effacement se fait donc AU GESTE —
 * `settleKnownPositionsBetween` après tout changement d'une paire (blocage, baisse de niveau,
 * retrait de consentement), `forgetKnownPositionsGivenBy` à l'entrée en fantôme.
 */
import type { LocationKnownItem } from '@meeshy/shared/types/location-ask';
import { readersSparedByGlobalGhost, type VeilDb } from '../bloodLocation/bloodLocationVeil';
import { locationFlowAmong, type LocationFlowDb } from './locationFlow';
import { forgetKnownPosition, forgetKnownPositionsGivenBy, knownPositionsOf, type LocationKnownKv } from './locationKnownStore';
import { locationFlowOf } from './locationFlow';

export type LocationKnownReadDeps = {
  readonly prisma: LocationFlowDb;
  readonly known: LocationKnownKv;
  readonly now: () => number;
  readonly report: (error: unknown) => void;
};

export async function knownPositionsServedTo(deps: LocationKnownReadDeps, readerId: string): Promise<readonly LocationKnownItem[]> {
  const stored = await knownPositionsOf(deps.known, readerId);
  if (stored.length === 0) return [];
  const verdicts = await locationFlowAmong(deps.prisma, {
    subjectId: readerId,
    subjectIs: 'reader',
    otherIds: stored.map((item) => item.userId),
    now: new Date(deps.now()),
  });
  const served = stored.filter((item) => verdicts.get(item.userId) === 'flows');
  const lapsed = stored.filter((item) => verdicts.get(item.userId) !== 'flows');
  await Promise.all(
    lapsed.map((item) => forgetKnownPosition(deps.known, { readerId, emitterId: item.userId }).catch((error: unknown) => deps.report(error))),
  );
  return served;
}

/** Je retire MA dernière position connue chez `readerId` (`DELETE /relations/:userId/location/known`). */
export async function withdrawKnownPosition(deps: Pick<LocationKnownReadDeps, 'known'>, pair: { readonly emitterId: string; readonly readerId: string }): Promise<void> {
  await forgetKnownPosition(deps.known, pair);
}

/** Après un changement de la paire : chaque sens que la loi ne laisse plus passer s'efface, pour de bon. */
export async function settleKnownPositionsBetween(
  deps: Pick<LocationKnownReadDeps, 'prisma' | 'known' | 'now'>,
  pair: { readonly userA: string; readonly userB: string },
): Promise<void> {
  const now = new Date(deps.now());
  const ways = [
    { emitterId: pair.userA, readerId: pair.userB },
    { emitterId: pair.userB, readerId: pair.userA },
  ];
  const verdicts = await Promise.all(ways.map((way) => locationFlowOf(deps.prisma, { ...way, now })));
  await Promise.all(ways.filter((_, index) => verdicts[index] !== 'flows').map((way) => forgetKnownPosition(deps.known, way)));
}

/**
 * L'entrée en fantôme efface ce que l'émetteur a laissé chez tous ceux que son fantôme atteint — tous
 * sauf le Sang qui tient le verrou (#25222) ; la sortie ne fait rien revenir. Un juge qui ne conclut
 * pas n'épargne personne.
 */
export async function forgetKnownPositionsAfterGhost(deps: Pick<LocationKnownReadDeps, 'known'> & { readonly prisma: VeilDb }, emitterId: string): Promise<void> {
  const spared = await readersSparedByGlobalGhost(deps.prisma, emitterId);
  await forgetKnownPositionsGivenBy(deps.known, emitterId, { except: spared });
}
