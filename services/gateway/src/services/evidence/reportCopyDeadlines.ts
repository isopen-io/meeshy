import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { reportEvidenceDestroyAfter } from '@meeshy/shared/utils/lapsed-message-retention';
import { destroyReportCopies, reportsWithCopies, setReportCopiesDeadline, type Vault } from './messageVault';

/**
 * LES COPIES D'UN SIGNALEMENT SUIVENT SON ÉTAT (#26336) : gardées tant qu'il est
 * ouvert, six mois après sa décision, détruites avec lui.
 *
 * Relu à chaque passe plutôt qu'écrit par chaque route qui ferme, rouvre ou
 * supprime un signalement : elles sont plusieurs, et une seule oubliée garderait
 * une preuve sans date de fin.
 *
 * Un signalement sans date de décision (`dismissed`) compte depuis sa dernière
 * écriture. Une copie dont le signalement manque attend une heure : elle se
 * scelle AVANT que la ligne du signalement existe.
 */
const PAGE = 200;
const WITHOUT_REPORT_FOR_MS = 60 * 60 * 1000;

const sameDate = (left: Date | null, right: Date | null): boolean => left?.getTime() === right?.getTime();

export async function followReports(vault: Vault, reports: Pick<PrismaClient, 'report'>, now: Date): Promise<number> {
  let destroyed = 0;
  let after: string | null = null;
  for (;;) {
    const page = await reportsWithCopies(vault, { after, take: PAGE });
    if (page.length === 0) return destroyed;
    const found = await reports.report.findMany({
      where: { id: { in: page.map(({ reportId }) => reportId) } },
      select: { id: true, status: true, resolvedAt: true, updatedAt: true },
      take: page.length,
    });
    const byId = new Map(found.map((report) => [report.id, report]));
    for (const { reportId, agreed, destroyAfter, lastSealedAt } of page) {
      const report = byId.get(reportId);
      if (!report) {
        if (now.getTime() - lastSealedAt.getTime() >= WITHOUT_REPORT_FOR_MS) destroyed += (await destroyReportCopies(vault, reportId, now)).destroyed;
        continue;
      }
      const deadline = reportEvidenceDestroyAfter(report.status, report.resolvedAt ?? report.updatedAt);
      if (!agreed || !sameDate(destroyAfter, deadline)) await setReportCopiesDeadline(vault, reportId, deadline);
    }
    if (page.length < PAGE) return destroyed;
    after = page[page.length - 1].reportId;
  }
}
