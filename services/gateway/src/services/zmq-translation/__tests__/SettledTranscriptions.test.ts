import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { entriesReadDuring } from '../../../__tests__/helpers/mapReads';
import { SettledTranscriptions } from '../SettledTranscriptions';

const TEN_MINUTES = 10 * 60_000;

describe('SettledTranscriptions', () => {
  let now = 1_800_000_000_000;
  beforeEach(() => { now = 1_800_000_000_000; jest.spyOn(Date, 'now').mockImplementation(() => now); });
  afterEach(() => jest.restoreAllMocks());

  it('ne relit pas les livraisons encore utiles à chaque nouvelle livraison (#26467)', async () => {
    const settled = new SettledTranscriptions();
    for (let i = 0; i < 999; i += 1) settled.mark(`task-${i}`);

    expect(await entriesReadDuring(() => settled.mark('one more'))).toBeLessThanOrEqual(1);
    expect(settled.has('task-0')).toBe(true);
  });

  it('reconnaît une livraison dix minutes après la DERNIÈRE fois qu elle est arrivée', () => {
    const settled = new SettledTranscriptions();
    settled.mark('repeated');
    now += TEN_MINUTES / 2;
    settled.mark('other');
    settled.mark('repeated');
    now += TEN_MINUTES / 2 + 1;
    settled.mark('later');

    expect(settled.has('repeated')).toBe(true);
    now += TEN_MINUTES / 2;
    expect(settled.has('repeated')).toBe(false);
  });

  it('garde les mille livraisons les plus récentes', () => {
    const settled = new SettledTranscriptions();
    for (let i = 0; i < 1_001; i += 1) settled.mark(`task-${i}`);

    expect(settled.has('task-0')).toBe(false);
    expect(settled.has('task-1')).toBe(true);
    expect(settled.has('task-1000')).toBe(true);
  });
});
