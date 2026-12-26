/**
 * #26481 — le temps moyen de résolution des signalements, calculé par la base. Seul un MongoDB
 * réel dit ce que `$avg` rend pour des dates, pour un signalement non traité, et pour aucun.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { ReportService } from '../report.service';

const HOUR = 3_600_000;
const OPENED = new Date('2026-01-01T00:00:00Z');

describeWithMongod('ReportService.getReportStats', () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let service: ReportService;

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('report_stats'));
    service = new ReportService(prisma as never);
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  const file = (status: string, hours: number | null) => prisma.report.create({
    data: {
      reportedType: 'message', reportedEntityId: '507f1f77bcf86cd799439002', reportType: 'spam', status, createdAt: OPENED,
      ...(hours === null ? {} : { resolvedAt: new Date(OPENED.getTime() + hours * HOUR) }),
    },
  });

  it('aucun signalement traité : zéro', async () => {
    await file('pending', null);
    expect((await service.getReportStats()).averageResolutionTimeHours).toBe(0);
  });

  it('la moyenne porte sur les signalements résolus ou refusés, et eux seuls', async () => {
    await file('resolved', 2);
    await file('rejected', 5);
    await file('resolved', null);
    await file('dismissed', 900);
    await file('under_review', 900);

    expect(await service.getReportStats()).toMatchObject({
      totalReports: 6, pendingReports: 1, underReviewReports: 1, resolvedReports: 2, rejectedReports: 1, dismissedReports: 1,
      averageResolutionTimeHours: 3.5,
    });
  });
});
