/**
 * LE RÉEL COMPTE COMME UN POST (#21188, décision porteur du 2026-11-30) — les défis « publier un post » et
 * « publier N posts » avancent pour un réel crédité comme pour un post ; la story et l'humeur n'y comptent pas,
 * et le défi « publier un réel » garde son propre signal.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { EngagementGameHooks } from '../EngagementGameHooks';
import { fakeGameDb, seedUser, USER } from './fakeGameDb';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../preferences/privacy-cache', () => ({
  loadPrivacyPreferencesCached: async (_prisma: unknown, ids: string[]) => new Map(ids.map((id) => [id, {}])),
}));

const todayKey = (): string => new Date().toISOString().slice(0, 10);

const setup = () => {
  const db = fakeGameDb();
  seedUser(db, { engagementScore: 4000, levelRecord: 20, timezone: 'UTC' }, USER);
  const at = new Date();
  const dayKey = todayKey();
  const mission = (slot: number, templateKey: string, signal: string) => ({
    id: `m${slot}`, userId: USER, dayKey, slot, templateKey, difficulty: 'hard', signal,
    prism: false, target: 3, progress: 0, reward: 10, glory: 0, seen: [], completedAt: null, paidPoints: null, rerolledAt: null, createdAt: at,
  });
  db.dailyMission.rows.push(
    mission(0, 'publish-posts', 'axis:content.post'),
    mission(1, 'publish-reel', 'reel-published'),
    mission(2, 'publish-story', 'axis:content.story'),
  );
  const creditPoints = jest.fn<(userId: string, points: number, axis: string) => Promise<void>>().mockResolvedValue(undefined);
  const hooks = new EngagementGameHooks(db.prisma, creditPoints as never);
  const credited = (operationKey: string) => hooks.onCredited({ userId: USER, operationKey, dayKey, timezone: 'UTC', record: 20 });
  const progressOf = (templateKey: string) => db.dailyMission.rows.find((row) => row.templateKey === templateKey)!.progress;
  return { credited, progressOf };
};

describe('un réel crédité', () => {
  it('fait avancer le défi « publier N posts »', async () => {
    const { credited, progressOf } = setup();

    await credited('content.reel');

    expect(progressOf('publish-posts')).toBe(1);
  });

  it('ne touche ni le défi « publier un réel », qui a son propre signal, ni la story', async () => {
    const { credited, progressOf } = setup();

    await credited('content.reel');

    expect(progressOf('publish-reel')).toBe(0);
    expect(progressOf('publish-story')).toBe(0);
  });
});

describe('un post crédité', () => {
  it('fait avancer le défi « publier N posts » une seule fois', async () => {
    const { credited, progressOf } = setup();

    await credited('content.post');

    expect(progressOf('publish-posts')).toBe(1);
  });
});

describe('une story ou une humeur créditée', () => {
  it('ne fait pas avancer le défi « publier N posts »', async () => {
    const { credited, progressOf } = setup();

    await credited('content.story');
    await credited('content.status');

    expect(progressOf('publish-posts')).toBe(0);
    expect(progressOf('publish-story')).toBe(1);
  });
});
