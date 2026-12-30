import { Suspense, lazy, useId, useState, type ReactNode } from 'react';

import { AdminGlyph } from '@/components/admin/admin-glyph';
import { AdminAnnouncement } from '@/components/admin/announcement';
import { AdminEntityList, type AdminColumn } from '@/components/admin/entity-list';
import { AdminButton } from '@/components/admin/button';
import { AdminDetailSheet } from '@/components/admin/detail-sheet';
import { AdminFilterChips, AdminListToolbar, type AdminToolbarFilter } from '@/components/admin/list-toolbar';
import { AdminMomentText } from '@/components/admin/meta';
import { AdminPageHeader } from '@/components/admin/page-header';
import { AdminSectionScreen } from '@/components/admin/section-screen';
import { AdminTabPanel, AdminTabs, useAdminTab } from '@/components/admin/tabs';
import { AdminInlineNotice, AdminOfflineNotice, AdminSkeleton } from '@/components/admin/states';
import { adminMomentOf } from '@/lib/admin/interpret/time';
import { interpretReportStatus, interpretReportType, interpretReportedEntity } from '@/lib/admin/interpret/enums';
import { formatCount } from '@/lib/admin/interpret/numbers';
import { ADMIN_PERIODS } from '@/lib/admin/period';
import {
  REPORTED_KINDS,
  REPORT_ASSIGNMENTS,
  REPORT_LIST_SPEC,
  REPORT_STATUSES,
  REPORT_TYPES,
  reportListQuery,
  type ReportFilterKey,
  type ReportIdFilterKey,
  type ReportSortKey,
} from '@/lib/admin/report-list';
import { reportModeratorOf, reportReporterOf } from '@/lib/admin/report-model';
import { useAdminList } from '@/lib/admin/use-admin-list';
import type { AdminDeps } from '@/lib/api/admin';
import { adminReportsListKey, loadAdminReports, type AdminReport } from '@/lib/api/admin-reports';
import { apiDeps } from '@/lib/api/deps';
import { currentAdminLanguage, suspendForAdminInterfaceCatalog, translateAdmin, type AdminLanguage } from '@/lib/i18n-admin-catalog';
import type { AdminOption } from '@/components/admin/list-toolbar';

import { withReportClosed } from '@/lib/admin/report-acts';

import type { AdminPage } from '@/lib/api/admin-page';
import { useLiveAnnouncer, type AnnouncementTone } from '@/lib/view/use-live-announcer';

import { AdminReportActBar } from './admin-report-acts';
import { ReportPerson, ReportReasonBadge, ReportStatusBadge, ReportedElement } from './admin-report-parts';

import { AdminReportsStats, REPORT_STATUS_COUNTS, useAdminReportStats } from './admin-reports-stats';

const LensModerationBlock = lazy(() => import('@/routes/admin-lens-moderation-block'));
const CommunityPacksModerationBlock = lazy(() => import('@/routes/admin-community-packs-moderation-block'));

/**
 * **LES SIGNALEMENTS** (#8876, #6726) — la file de modération : ce que la
 * communauté a signalé, qui l'a signalé, qui le traite, où en est le dossier.
 *
 * Le seuil de la section est celui de ses dix routes, `canModerateContent`
 * (décision #6843, option C) : un lecteur qui ne le porte ni ne voit la tuile,
 * ni n'ouvre l'écran (`AdminSectionScreen` rend alors le refus unique). Ce que
 * le bandeau et la liste servent — noms, extraits, statistiques — n'exige rien de
 * plus que cette capacité.
 *
 * La liste pose ses filtres dans l'ADRESSE (statut, motif, genre, prise en
 * charge, période, et « tous les signalements qui visent CET élément »), trie
 * sur les trois dates que la passerelle sait trier, pagine par offset ; aucune
 * recherche — la route n'en sert pas. Chaque rangée ouvre la fiche.
 */
const defaultNow = (): Date => new Date();

const option = (value: string, label: string): AdminOption => ({ value, label });

type InjectedPanel = (onAnnounce: (message: string, tone?: AnnouncementTone) => void) => ReactNode;

type ReportsPanelProps = {
  readonly language: AdminLanguage;
  readonly deps?: AdminDeps;
  readonly now?: () => Date;
  readonly lens?: InjectedPanel;
  readonly packs?: InjectedPanel;
};

const REPORT_TABS = ['reports', 'lens', 'packs'] as const;
type ReportTab = (typeof REPORT_TABS)[number];

export function AdminReportsPanel({ language, deps = apiDeps, now = defaultNow, lens, packs }: ReportsPanelProps) {
  const announcer = useLiveAnnouncer();
  const tabsBase = useId();
  const [tab, setTab] = useAdminTab<ReportTab>(REPORT_TABS, 'reports');
  const panels = { lens, packs };
  const tabs = REPORT_TABS.filter((id) => id === 'reports' || panels[id] !== undefined);
  const injected = tab === 'reports' ? undefined : panels[tab];
  const list = useAdminList<AdminReport, ReportSortKey, ReportFilterKey, ReportIdFilterKey>({
    spec: REPORT_LIST_SPEC,
    queryKey: adminReportsListKey,
    enabled: true,
    staleTime: 30_000,
    load: async (state, signal) => loadAdminReports({ ...deps, query: reportListQuery(state, now()), signal }),
  });

  const all = translateAdmin(language, 'admin.list.all');
  const filter = (id: ReportFilterKey, label: string, options: readonly AdminOption[]): AdminToolbarFilter => ({
    id,
    label,
    value: list.state.filters[id] ?? '',
    options,
    onChange: (value) => list.filter(id, value === '' ? null : value),
  });

  const [statsOpen, setStatsOpen] = useState(false);
  const stats = useAdminReportStats(deps).data;
  const narrowed = Object.keys(list.state.filters).some((key) => key !== 'status') || list.state.ids.reportedEntityId !== undefined;
  const countOf = (status: string): { readonly count?: string } => {
    if (stats === undefined || narrowed) return {};
    const count = status === '' ? stats.total : REPORT_STATUS_COUNTS[status]?.(stats);
    return count === undefined ? {} : { count: formatCount(count, language) };
  };
  const statusChips = [
    { value: '', label: all, ...countOf('') },
    ...REPORT_STATUSES.map((status) => ({ value: status, label: interpretReportStatus(status, language).label, ...countOf(status) })),
  ];

  const filters: readonly AdminToolbarFilter[] = [
    filter('reportType', translateAdmin(language, 'admin.moderation.filter.reportType'), [
      option('', all),
      ...REPORT_TYPES.map((type) => option(type, interpretReportType(type, language).label)),
    ]),
    filter('reportedType', translateAdmin(language, 'admin.moderation.filter.reportedType'), [
      option('', all),
      ...REPORTED_KINDS.map((kind) => option(kind, interpretReportedEntity(kind, language).label)),
    ]),
    filter('assigned', translateAdmin(language, 'admin.moderation.filter.assigned'), [
      option('', all),
      ...REPORT_ASSIGNMENTS.map((assigned) => option(assigned, translateAdmin(language, assigned === 'me' ? 'admin.moderation.filter.assigned.me' : 'admin.moderation.filter.assigned.none'))),
    ]),
    filter('period', translateAdmin(language, 'admin.moderation.filter.period'), [
      option('', translateAdmin(language, 'admin.moderation.filter.period.all')),
      ...ADMIN_PERIODS.map((period) => option(period, translateAdmin(language, `admin.kit.period.${period}`))),
    ]),
  ];

  const moment = (iso: string | null) => <AdminMomentText moment={adminMomentOf(iso, now(), language)} />;
  const closedAt = (report: AdminReport) => (report.status === 'resolved' || report.status === 'rejected' ? report.resolvedAt : null);

  const columns: readonly AdminColumn<AdminReport>[] = [
    { id: 'reported', header: translateAdmin(language, 'admin.moderation.col.reported'), primary: true, cell: (row) => <ReportedElement language={language} report={row} primary /> },
    { id: 'reason', header: translateAdmin(language, 'admin.moderation.col.reason'), cell: (row) => <ReportReasonBadge language={language} reportType={row.reportType} /> },
    { id: 'status', header: translateAdmin(language, 'admin.moderation.col.status'), cell: (row) => <ReportStatusBadge language={language} status={row.status} /> },
    { id: 'reporter', header: translateAdmin(language, 'admin.moderation.col.reporter'), cell: (row) => <ReportPerson language={language} view={reportReporterOf(row, language)} /> },
    { id: 'moderator', header: translateAdmin(language, 'admin.moderation.col.moderator'), priority: 3, cell: (row) => <ReportPerson language={language} view={reportModeratorOf(row, language)} /> },
    { id: 'received', header: translateAdmin(language, 'admin.moderation.col.received'), sortKey: 'createdAt', cell: (row) => moment(row.createdAt) },
    { id: 'resolved', header: translateAdmin(language, 'admin.moderation.col.resolved'), sortKey: 'resolvedAt', priority: 3, cell: (row) => moment(closedAt(row)) },
    { id: 'updated', header: translateAdmin(language, 'admin.moderation.col.updated'), sortKey: 'updatedAt', priority: 3, cell: (row) => moment(row.updatedAt) },
    {
      /* TRAITER EN UN GESTE (#10394) : l'action sur le contenu et la clôture du dossier, depuis la ligne. */
      id: 'acts',
      header: translateAdmin(language, 'admin.gesture.report.col'),
      cell: (row) => (
        <AdminReportActBar
          language={language}
          report={row}
          onAnnounce={announcer.announce}
          deps={deps}
          optimistic={{ key: adminReportsListKey(list.address), apply: (before, act) => withReportClosed(before as AdminPage<AdminReport>, row.id, act) }}
        />
      ),
    },
  ];

  const scopedToEntity = list.state.ids.reportedEntityId !== undefined;

  return (
    <div className="grid gap-6" data-admin-reports>
      <AdminPageHeader
        language={language}
        title={translateAdmin(language, 'admin.nav.reports')}
        place={{ section: 'reports' }}
        actions={
          injected !== undefined ? undefined : (
            <AdminButton popup="dialog" data={{ 'data-admin-reports-stats-open': '' }} onClick={() => setStatsOpen(true)}>
              <AdminGlyph name="chartBar" size={16} />
              {translateAdmin(language, 'admin.moderation.stats.open')}
            </AdminButton>
          )
        }
      />
      {tabs.length === 1 ? null : (
        <AdminTabs
          idBase={tabsBase}
          label={translateAdmin(language, 'admin.nav.reports')}
          tabs={tabs.map((id) => ({ id, label: translateAdmin(language, `admin.moderation.tab.${id}`) }))}
          active={tab}
          onChange={setTab}
        />
      )}
      <AdminOfflineNotice language={language} />
      {injected !== undefined ? (
        <AdminTabPanel idBase={tabsBase} tab={tab}>
          {injected(announcer.announce)}
        </AdminTabPanel>
      ) : null}
      {injected === undefined && scopedToEntity ? (
        <AdminInlineNotice
          tone="info"
          text={translateAdmin(language, 'admin.moderation.list.onEntity')}
          action={
            <button
              type="button"
              data-admin-list-reset
              onClick={list.reset}
              className="btn-press-fade rounded-chip px-3 text-caption font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{ minHeight: 44, color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
            >
              {translateAdmin(language, 'admin.moderation.list.onEntityReset')}
            </button>
          }
        />
      ) : null}
      {injected !== undefined ? null : (
        <AdminEntityList
          language={language}
          section="reports"
          list={list}
          columns={columns}
          rowKey={(row) => row.id}
          rowTarget={(row) => ({ kind: 'entity', entity: 'report', id: row.id })}
          caption={translateAdmin(language, 'admin.moderation.list.caption')}
          toolbar={
            <div className="grid gap-3">
              <AdminListToolbar language={language} secondary={filters} onReset={list.reset} />
              <AdminFilterChips
                label={translateAdmin(language, 'admin.moderation.filter.status')}
                options={statusChips}
                value={list.state.filters.status ?? ''}
                anchor="data-admin-report-status-chip"
                onChange={(value) => list.filter('status', value === '' ? null : value)}
              />
            </div>
          }
          empty={{ title: translateAdmin(language, 'admin.moderation.list.empty') }}
          filteredEmpty={{ title: translateAdmin(language, 'admin.moderation.list.filteredEmpty') }}
        />
      )}
      <AdminDetailSheet language={language} id="reports-stats" title={translateAdmin(language, 'admin.moderation.stats.open')} open={statsOpen} onClose={() => setStatsOpen(false)}>
        <AdminReportsStats language={language} deps={deps} />
      </AdminDetailSheet>
      <AdminAnnouncement text={announcer.text} tone={announcer.tone} />
    </div>
  );
}

export default function AdminReportsScreen() {
  const language = currentAdminLanguage();
  suspendForAdminInterfaceCatalog(language);

  return (
    <AdminSectionScreen section="reports" language={language} title={translateAdmin(language, 'admin.nav.reports')}>
      {(reach) => (
        <AdminReportsPanel
          language={language}
          {...((reach.can('canModerateContent')
            ? {
                lens: (onAnnounce) => (
                  <Suspense fallback={<AdminSkeleton rows={3} />}>
                    <LensModerationBlock language={language} onAnnounce={onAnnounce} />
                  </Suspense>
                ),
                packs: (onAnnounce) => (
                  <Suspense fallback={<AdminSkeleton rows={3} />}>
                    <CommunityPacksModerationBlock language={language} onAnnounce={onAnnounce} />
                  </Suspense>
                ),
              }
            : {}) satisfies Pick<ReportsPanelProps, 'lens' | 'packs'>)}
        />
      )}
    </AdminSectionScreen>
  );
}
