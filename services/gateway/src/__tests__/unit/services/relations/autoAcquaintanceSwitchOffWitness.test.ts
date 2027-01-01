/**
 * TÉMOIN #14680 / #14494 — sur plusieurs jours simulés, un expéditeur adulte
 * voit la même suite d’événements chez un majeur et chez un mineur quand
 * l’interrupteur serveur est éteint : pas de lien, pas de notification de
 * lien, et les features ouvertes par la Connaissance (frappe, accusés de
 * lecture, Ne pas déranger) restent fermées de la même façon des deux côtés.
 * Le comptage des échanges continue, pour l’éligibilité Proche et Sang.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { evaluateAutoAcquaintance, type AcquaintanceNotice } from '../../../../services/relations/autoAcquaintance';
import { recordPairInteraction } from '../../../../services/relations/pairInteractionRecorder';
import { resolveRelationAccess } from '@meeshy/shared/utils/relation-access';
import { pairInteractionStore } from '../../../helpers/pair-interaction-store';

const SENDER = '5f0000000000000000000001';
const ADULT = '5f0000000000000000000002';
const MINOR = '5f0000000000000000000003';
const ADULT_BIRTH = new Date('1990-01-01T00:00:00Z');
const MINOR_BIRTH = new Date('2012-01-01T00:00:00Z');

const user = (id: string, birthDate: Date) => ({ id, birthDate, blockedUserIds: [] as string[] });

const QUALIFYING: ReadonlyArray<readonly [string, number]> = [
  ['message', 4],
  ['reaction', 2],
  ['postView', 2],
  ['audio', 2],
];

async function recordQualifyingDay(prisma: ReturnType<typeof pairInteractionStore>['prisma'], actorId: string, otherId: string, at: Date): Promise<void> {
  for (const [nature, count] of QUALIFYING) {
    for (let i = 0; i < count; i += 1) {
      expect(await recordPairInteraction(prisma, { actorId, otherId, nature: nature as never, at })).toBe('recorded');
    }
  }
}

describe('#14680 — témoin multi-jours, interrupteur éteint', () => {
  const ENV_KEY = 'AUTO_ACQUAINTANCE_ENABLED';
  let saved: string | undefined;

  beforeEach(() => {
    saved = process.env[ENV_KEY];
    delete process.env[ENV_KEY];
  });

  afterEach(() => {
    if (saved === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = saved;
  });

  it('trois jours d’échanges qualifiants : aucun lien ni notification des deux côtés, comptage intact', async () => {
    const store = pairInteractionStore({
      users: [user(SENDER, ADULT_BIRTH), user(ADULT, ADULT_BIRTH), user(MINOR, MINOR_BIRTH)],
    });
    const notices: AcquaintanceNotice[] = [];
    const days = [29, 30, 31].map((dayOfMonth) => new Date(Date.UTC(2026, 9, dayOfMonth, 10)));
    const adultOutcomes: string[] = [];
    const minorOutcomes: string[] = [];

    for (const now of days) {
      await recordQualifyingDay(store.prisma, SENDER, ADULT, now);
      await recordQualifyingDay(store.prisma, ADULT, SENDER, now);
      await recordQualifyingDay(store.prisma, SENDER, MINOR, now);
      await recordQualifyingDay(store.prisma, MINOR, SENDER, now);

      const deps = { prisma: store.prisma, notify: async (notice: AcquaintanceNotice) => { notices.push(notice); }, now: () => now };
      adultOutcomes.push(await evaluateAutoAcquaintance(deps, { userA: SENDER, userB: ADULT }));
      minorOutcomes.push(await evaluateAutoAcquaintance(deps, { userA: SENDER, userB: MINOR }));
    }

    expect(adultOutcomes).toEqual(['disabled', 'disabled', 'disabled']);
    expect(minorOutcomes).toEqual(['minor', 'minor', 'minor']);
    expect(store.relations()).toHaveLength(0);
    expect(notices).toHaveLength(0);
    expect(store.days()).toHaveLength(6);
  });

  it('sans lien, frappe, accusés de lecture et Ne pas déranger se jugent de la même façon face à un majeur et à un mineur', () => {
    const features = ['dm.typing', 'dm.readReceipts', 'presence.dnd'] as const;
    const verdictFor = (viewerId: string, targetId: string, viewerMinor: 'adult' | 'minor', targetMinor: 'adult' | 'minor', feature: (typeof features)[number]) =>
      resolveRelationAccess({
        viewerId, targetId,
        grantedByViewer: 'PUBLIC', grantedByTarget: 'PUBLIC',
        sharesCommunity: false, blockedEitherWay: false,
        viewerMinor, targetMinor, feature,
      });

    const adultPair = features.map((feature) => verdictFor(SENDER, ADULT, 'adult', 'adult', feature));
    const minorPair = features.map((feature) => verdictFor(SENDER, MINOR, 'adult', 'minor', feature));
    const minorReverse = features.map((feature) => verdictFor(MINOR, SENDER, 'minor', 'adult', feature));

    const shape = (verdicts: ReturnType<typeof verdictFor>[]) => verdicts.map((v) => [v.allowed, v.effectiveLevel, v.reason]);
    expect(shape(adultPair)).toEqual(shape(minorPair));
    expect(shape(adultPair)).toEqual(shape(minorReverse));
    expect(shape(adultPair)).toEqual([
      [false, 'PUBLIC', 'level'],
      [false, 'PUBLIC', 'level'],
      [false, 'PUBLIC', 'level'],
    ]);
  });
});
