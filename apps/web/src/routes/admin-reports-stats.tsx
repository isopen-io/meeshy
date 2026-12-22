import { useQuery } from '@tanstack/react-query';

import { AdminShareChart } from '@/components/admin/charts/share-chart';
import { AdminStatCard, AdminStatGrid } from '@/components/admin/stat-card';
import { interpretReportType, interpretReportedEntity } from '@/lib/admin/interpret/enums';
import { formatCount } from '@/lib/admin/interpret/numbers';
import { formatDuration } from '@/lib/admin/interpret/time';
import type { AdminDeps } from '@/lib/api/admin';
import { unwrap } from '@/lib/api/client';
import {
  ADMIN_REPORTS_STATS_KEY,
  loadAdminReportStats,
  type AdminReportCount,
  type AdminReportStats,
} from '@/lib/api/admin-reports';
import { translateAdmin, type AdminLanguage } from '@/lib/i18n-admin-catalog';

function shareData(counts: readonly AdminReportCount[], labelOf: (key: string) => string) {
  return counts.map((entry) => ({ key: entry.key, label: labelOf(entry.key), value: entry.count }));
}

export const REPORT_STATUS_COUNTS: Readonly<Record<string, (stats: AdminReportStats) => number>> = {
  pending: (stats) => stats.pending,
  under_review: (stats) => stats.underReview,
  resolved: (stats) => stats.resolved,
  rejected: (stats) => stats.rejected,
  dismissed: (stats) => stats.dismissed,
};

export function useAdminReportStats(deps: AdminDeps) {
  return useQuery({
    queryKey: ADMIN_REPORTS_STATS_KEY,
    queryFn: async ({ signal }) => unwrap(await loadAdminReportStats({ ...deps, signal })),
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

/**
 * **LES STATISTIQUES DE LA FILE DE MODÉRATION** (#8876, #6726, #25402) — `GET /admin/reports/stats`,
 * dans la feuille « Statistiques » de l'en-tête : les comptes par statut vivent sur les puces
 * qui filtrent la liste, la feuille garde le délai moyen de résolution **hors dossiers classés
 * sans suite** et deux répartitions (motifs, genres de contenu) quand il y a de quoi répartir.
 */
export function AdminReportsStats({ language, deps }: { readonly language: AdminLanguage; readonly deps: AdminDeps }) {
  const query = useAdminReportStats(deps);

  const stats = query.data;
  const state = stats !== undefined ? 'ready' : query.isPending ? 'loading' : 'error';
  const retry = () => void query.refetch();
  const closedWithDate = stats === undefined ? 0 : stats.resolved + stats.rejected;
  const topOf = (counts: readonly AdminReportCount[], labelOf: (key: string) => string): string => {
    const first = counts[0];
    return first === undefined
      ? ''
      : translateAdmin(language, 'admin.moderation.stats.top', { label: labelOf(first.key), count: formatCount(first.count, language) });
  };
  const typeLabel = (key: string) => interpretReportType(key, language).label;
  const kindLabel = (key: string) => interpretReportedEntity(key, language).label;

  return (
    <section aria-label={translateAdmin(language, 'admin.moderation.stats.heading')} data-admin-moderation-stats className="grid gap-3">
      <AdminStatGrid columns={3}>
        <AdminStatCard
          language={language}
          anchor="average"
          label={translateAdmin(language, 'admin.moderation.stats.average')}
          value={stats === undefined || closedWithDate === 0 ? '—' : formatDuration(stats.averageResolutionHours * 3600, 's', language)}
          caption={translateAdmin(language, closedWithDate === 0 && stats !== undefined ? 'admin.moderation.stats.averageNone' : 'admin.moderation.stats.averageNote')}
          state={state}
          onRetry={retry}
        />
      </AdminStatGrid>
      {stats === undefined || stats.total === 0 ? null : (
        <div className="grid gap-3 @2xl:grid-cols-2 md:gap-4">
          <AdminShareChart
            language={language}
            id="reasons"
            title={translateAdmin(language, 'admin.moderation.stats.byType')}
            data={shareData(stats.byType, typeLabel)}
            format={(value) => formatCount(value, language)}
            summary={topOf(stats.byType, typeLabel)}
          />
          <AdminShareChart
            language={language}
            id="kinds"
            title={translateAdmin(language, 'admin.moderation.stats.byKind')}
            data={shareData(stats.byReportedType, kindLabel)}
            format={(value) => formatCount(value, language)}
            summary={topOf(stats.byReportedType, kindLabel)}
          />
        </div>
      )}
    </section>
  );
}
