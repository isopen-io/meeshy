/**
 * « DISPO POUR UN APPEL » SOUS LE FANTÔME GLOBAL (#25222, décision porteur du 2026-12-20) : le fantôme
 * coupe le statut pour tous, sauf pour le Sang qui tient le verrou et que C7 n'écarte pas. L'exclusion
 * par personne (`callAvailabilityShared: false`) garde son sens, et les quatre features dont la garde
 * est LÉGALE (chute, sommeil, malaise, pas du jour) ne sont jamais levées par le verrou.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { callAvailabilityAllowedAmong } from '../../../../services/callAvailability/callAvailabilityAccess';
import { fallAllowedAmong } from '../../../../services/fallDetection/fallAccess';
import { sleepAllowedAmong } from '../../../../services/sleep/sleepAccess';
import { unwellAllowedAmong } from '../../../../services/unwell/unwellAccess';
import { activityAllowedAmong } from '../../../../services/activity/activityAccess';
import { AMI, EMETTEUR, LECTEURS, SANS_ACCORD, T0, VERROU, ghostLockWorld, withFailingSettings } from '../../../helpers/ghost-blood-lock-world';

const now = new Date(T0);
const sorted = (set: ReadonlySet<string>): string[] => [...set].sort();

describe('callAvailabilityAllowedAmong — le fantôme global épargne le seul Sang qui tient le verrou', () => {
  it('côté émetteur : VERROU, lui seul', async () => {
    const { prisma } = ghostLockWorld();
    expect(sorted(await callAvailabilityAllowedAmong(prisma, { subjectId: EMETTEUR, subjectIs: 'target', otherIds: LECTEURS, now }))).toEqual([VERROU]);
  });

  it('côté lecteur : le même verdict', async () => {
    const { prisma } = ghostLockWorld();
    const seen = await Promise.all(LECTEURS.map((reader) => callAvailabilityAllowedAmong(prisma, { subjectId: reader, subjectIs: 'viewer', otherIds: [EMETTEUR], now })));
    expect(LECTEURS.filter((_, index) => seen[index].has(EMETTEUR))).toEqual([VERROU]);
  });

  it('l’exclusion par personne garde son sens : VERROU exclu ne voit rien', async () => {
    const { prisma } = ghostLockWorld({ settings: [{ ownerId: EMETTEUR, otherId: VERROU, callAvailabilityShared: false }] });
    const { prisma: plain } = ghostLockWorld({ ghost: false, settings: [{ ownerId: EMETTEUR, otherId: VERROU, callAvailabilityShared: false }] });
    expect(sorted(await callAvailabilityAllowedAmong(prisma, { subjectId: EMETTEUR, subjectIs: 'target', otherIds: [VERROU], now }))).toEqual([]);
    expect(sorted(await callAvailabilityAllowedAmong(plain, { subjectId: EMETTEUR, subjectIs: 'target', otherIds: [VERROU], now }))).toEqual([]);
  });

  it('un juge qui ne conclut pas : le fantôme coupe, VERROU compris', async () => {
    const { prisma } = ghostLockWorld();
    const failing = withFailingSettings(prisma, new Error('base injoignable'));
    const judgeOnly = {
      ...prisma,
      relationFeatureSetting: {
        ...prisma.relationFeatureSetting,
        findMany: (args: { where: Record<string, unknown> }) =>
          'bloodBundleAcceptedAt' in args.where ? failing.relationFeatureSetting.findMany(args as never) : prisma.relationFeatureSetting.findMany(args as never),
      },
    } as unknown as typeof prisma;
    expect(sorted(await callAvailabilityAllowedAmong(judgeOnly, { subjectId: EMETTEUR, subjectIs: 'target', otherIds: LECTEURS, now }))).toEqual([]);
  });

  it('hors fantôme, l’Ami et le Sang sans accord voient le statut comme avant', async () => {
    const { prisma } = ghostLockWorld({ ghost: false });
    const allowed = await callAvailabilityAllowedAmong(prisma, { subjectId: EMETTEUR, subjectIs: 'target', otherIds: LECTEURS, now });
    expect([VERROU, SANS_ACCORD, AMI].every((reader) => allowed.has(reader))).toBe(true);
  });
});

describe('les quatre gardes LÉGALES ne sont jamais levées par le verrou du Sang', () => {
  const LEGAL = [
    ['health.fall', fallAllowedAmong],
    ['device.sleep', sleepAllowedAmong],
    ['health.unwell', unwellAllowedAmong],
    ['health.activity', activityAllowedAmong],
  ] as const;

  it.each(LEGAL)('%s : sans l’accord légal de l’émetteur, VERROU ne reçoit rien, fantôme ou non', async (_feature, allowedAmong) => {
    const ghost = ghostLockWorld();
    const plain = ghostLockWorld({ ghost: false });
    expect(sorted(await allowedAmong(ghost.prisma, { subjectId: EMETTEUR, subjectIs: 'target', otherIds: LECTEURS, now }))).toEqual([]);
    expect(sorted(await allowedAmong(plain.prisma, { subjectId: EMETTEUR, subjectIs: 'target', otherIds: LECTEURS, now }))).toEqual([]);
  });
});
