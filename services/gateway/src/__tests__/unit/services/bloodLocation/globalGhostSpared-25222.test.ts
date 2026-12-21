/**
 * LE JUGE UNIQUE DU FANTÔME GLOBAL FACE AU SANG (#25222, décision porteur du 2026-12-20) : le fantôme
 * global coupe toute émission de position pour tous, sauf pour le Sang qui TIENT LE VERROU (accord au
 * palier à la version courante, Sang réel, aucun blocage) et que la protection C7 n'écarte pas. Jugé
 * sur les lectures vraies du monde des cercles : un `where` faux rend un verdict faux.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { globalGhostSparedAmong, readersSparedByGlobalGhost, pointVeilOf, ownersHidingFrom } from '../../../../services/bloodLocation/bloodLocationVeil';
import { AMI, BLOQUE, EMETTEUR, LECTEURS, MINEUR, SANS_ACCORD, VERROU, ghostLockWorld, withFailingSettings } from '../../../helpers/ghost-blood-lock-world';

const sorted = (set: ReadonlySet<string>): string[] => [...set].sort();

describe('globalGhostSparedAmong — qui le fantôme global n’atteint pas', () => {
  it('côté émetteur : le seul Sang qui tient le verrou ; ni le Sang sans accord, ni l’Ami, ni le bloqué, ni le mineur protégé', async () => {
    const { prisma } = ghostLockWorld();
    expect(sorted(await globalGhostSparedAmong(prisma, { subjectId: EMETTEUR, subjectIs: 'owner', otherIds: LECTEURS }))).toEqual([VERROU]);
  });

  it('côté lecteur : le même verdict, lu depuis chacun', async () => {
    const { prisma } = ghostLockWorld();
    const verdicts = await Promise.all(LECTEURS.map((reader) => globalGhostSparedAmong(prisma, { subjectId: reader, subjectIs: 'reader', otherIds: [EMETTEUR] })));
    expect(LECTEURS.filter((_, index) => verdicts[index].has(EMETTEUR))).toEqual([VERROU]);
  });

  it('l’accord est celui de l’ÉMETTEUR : un accord donné par le lecteur seul n’épargne rien', async () => {
    const { prisma } = ghostLockWorld({ settings: [{ ownerId: SANS_ACCORD, otherId: EMETTEUR, bloodBundleAcceptedAt: new Date('2026-12-01T00:00:00.000Z'), bloodBundleVersion: 'ancienne' }] });
    expect(sorted(await globalGhostSparedAmong(prisma, { subjectId: EMETTEUR, subjectIs: 'owner', otherIds: [SANS_ACCORD] }))).toEqual([]);
  });

  it('un accord à une version périmée du palier n’épargne rien, dans les deux orientations', async () => {
    const { prisma } = ghostLockWorld({ settings: [{ ownerId: EMETTEUR, otherId: SANS_ACCORD, bloodBundleAcceptedAt: new Date('2026-12-01T00:00:00.000Z'), bloodBundleVersion: 'ancienne' }] });
    expect(sorted(await globalGhostSparedAmong(prisma, { subjectId: EMETTEUR, subjectIs: 'owner', otherIds: [SANS_ACCORD] }))).toEqual([]);
    expect(sorted(await globalGhostSparedAmong(prisma, { subjectId: SANS_ACCORD, subjectIs: 'reader', otherIds: [EMETTEUR] }))).toEqual([]);
    expect(sorted(await readersSparedByGlobalGhost(prisma, EMETTEUR))).toEqual([VERROU]);
  });

  it('un juge qui ne conclut pas n’épargne personne : le fantôme coupe', async () => {
    const { prisma } = ghostLockWorld();
    const failing = withFailingSettings(prisma, new Error('base injoignable'));
    expect(sorted(await globalGhostSparedAmong(failing, { subjectId: EMETTEUR, subjectIs: 'owner', otherIds: LECTEURS }))).toEqual([]);
    expect(sorted(await readersSparedByGlobalGhost(failing, EMETTEUR))).toEqual([]);
  });

  it('une erreur de CODE remonte au lieu de se déguiser en « personne n’est épargné »', async () => {
    const { prisma } = ghostLockWorld();
    await expect(globalGhostSparedAmong(withFailingSettings(prisma, new TypeError('x is not a function')), { subjectId: EMETTEUR, subjectIs: 'owner', otherIds: LECTEURS })).rejects.toThrow(TypeError);
  });
});

describe('readersSparedByGlobalGhost — tous les lecteurs que mon fantôme épargne', () => {
  it('le Sang qui tient le verrou, lui seul', async () => {
    const { prisma } = ghostLockWorld();
    expect(sorted(await readersSparedByGlobalGhost(prisma, EMETTEUR))).toEqual([VERROU]);
  });
});

describe('le voile de la position continue rend le même verdict que le juge', () => {
  it('pointVeilOf autorise exactement ceux que le juge épargne ; ownersHidingFrom masque aux autres', async () => {
    const { prisma } = ghostLockWorld();
    const veil = await pointVeilOf(prisma, EMETTEUR);
    const hidingFrom = await Promise.all(LECTEURS.map((reader) => ownersHidingFrom(prisma, reader, [EMETTEUR])));
    expect(sorted(veil.onlyTo ?? new Set())).toEqual([VERROU]);
    expect(LECTEURS.filter((_, index) => !hidingFrom[index].has(EMETTEUR))).toEqual([VERROU]);
    expect([AMI, BLOQUE, MINEUR, SANS_ACCORD].every((reader) => hidingFrom[LECTEURS.indexOf(reader)].has(EMETTEUR))).toBe(true);
  });
});
