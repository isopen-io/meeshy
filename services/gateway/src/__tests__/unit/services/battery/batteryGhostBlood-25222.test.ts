/**
 * LA BATTERIE OUVERTE PAR UN PARTAGE DE POSITION, SOUS LE FANTÔME GLOBAL (#25222) : le fantôme met en
 * pause la batterie que le partage accorde, sauf pour le Sang qui tient le verrou — le même juge que la
 * position (`globalGhostSparedAmong`). Un Sang au verrou recevait déjà la batterie par l'accord au palier ;
 * ce qui se prouve ici est la POLARITÉ : le Sang sans accord en fantôme reste coupé, et le juge n'est lu que si un
 * partage accorde quelque chose, condition indépendante du fantôme.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { batteryAccessAmong } from '../../../../services/battery/batteryAccess';
import { EMETTEUR, SANS_ACCORD, T0, VERROU, ghostLockWorld } from '../../../helpers/ghost-blood-lock-world';

const now = new Date(T0);
const REFUS = [SANS_ACCORD, VERROU].map((otherId) => ({ ownerId: EMETTEUR, otherId, batteryShared: false }));
const grants = (readers: readonly string[]) => new Map([[EMETTEUR.toLowerCase(), new Set(readers.map((reader) => reader.toLowerCase()))]]);

describe('batteryAccessAmong — la batterie du partage sous le fantôme global', () => {
  it('hors fantôme, le partage accorde la batterie à au Sang sans accord qui ne l’avait pas reçue', async () => {
    const { prisma } = ghostLockWorld({ ghost: false, settings: REFUS });
    const access = await batteryAccessAmong(prisma, { subjectId: EMETTEUR, subjectIs: 'target', otherIds: [SANS_ACCORD], now, sharedGrants: grants([SANS_ACCORD]) });
    expect(access.get(SANS_ACCORD)?.allowed).toBe(true);
  });

  it('en fantôme, le partage n’accorde plus rien au Sang sans accord ; le Sang qui tient le verrou garde la batterie', async () => {
    const { prisma } = ghostLockWorld({ settings: REFUS });
    const access = await batteryAccessAmong(prisma, { subjectId: EMETTEUR, subjectIs: 'target', otherIds: [SANS_ACCORD, VERROU], now, sharedGrants: grants([SANS_ACCORD, VERROU]) });
    expect(access.get(SANS_ACCORD)?.allowed).toBe(false);
    expect(access.get(VERROU)?.allowed).toBe(true);
  });

  it('côté lecteur : le même verdict', async () => {
    const { prisma } = ghostLockWorld({ settings: REFUS });
    const seen = await Promise.all([SANS_ACCORD, VERROU].map((reader) => batteryAccessAmong(prisma, { subjectId: reader, subjectIs: 'viewer', otherIds: [EMETTEUR], now, sharedGrants: grants([reader]) })));
    expect(seen.map((access) => access.get(EMETTEUR)?.allowed)).toEqual([false, true]);
  });
});
