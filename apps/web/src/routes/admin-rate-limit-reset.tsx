import { useState } from 'react';

import type { RateLimitResetReport } from '@meeshy/shared/types/admin-rate-limits';

import { AdminAnnouncement } from '@/components/admin/announcement';
import { AdminButton } from '@/components/admin/button';
import { AdminConfirmSheet } from '@/components/admin/confirm-sheet';
import { EDGE, INK, INK2, SURFACE } from '@/components/admin/tone';
import { useAdminAction } from '@/lib/admin/use-admin-action';
import { useAdminReach } from '@/lib/admin/use-admin-reach';
import type { AdminDeps } from '@/lib/api/admin';
import { resetAllRateLimits, resetUserRateLimits } from '@/lib/api/admin-rate-limits';
import type { ApiResult } from '@/lib/api/http';
import { translateAdmin, type AdminLanguage, type AdminPlainCatalogKey } from '@/lib/i18n-admin-catalog';
import { useOnline } from '@/lib/net/online';
import type { AnnouncementTone } from '@/lib/view/use-live-announcer';
import { useLiveAnnouncer } from '@/lib/view/use-live-announcer';

/**
 * **REMETTRE À ZÉRO LES LIMITES DE DÉBIT, EN UN BOUTON** (#24173) — sur la fiche d'un membre
 * (ses limites) et dans les opérations du serveur (toutes celles de l'application). Le bouton
 * ouvre la feuille de confirmation du kit (`AdminConfirmSheet` : ce qui va se passer, le motif
 * proposé à l'ADMIN, le geste nommé par son verbe), puis le compte rendu se DIT sous le
 * bouton : combien de compteurs sont tombés, par famille, et si le parcours a été interrompu.
 * Un refus se dit en mots (`useAdminAction`). Hors ligne, le bouton est fermé.
 *
 * Les libellés viennent de l'appelant : la fiche les lit dans le fragment « personnes »,
 * l'écran des opérations dans le fragment « opérations » — chacun dans le catalogue que son
 * écran charge.
 */
export type RateLimitResetLabels = {
  readonly button: AdminPlainCatalogKey;
  readonly title: AdminPlainCatalogKey;
  readonly body: AdminPlainCatalogKey;
  readonly done: AdminPlainCatalogKey;
  /** « {count} compteurs remis à zéro » */
  readonly report: 'admin.people.rateLimits.report' | 'admin.ops.rateLimits.report';
  readonly reportNone: AdminPlainCatalogKey;
  readonly truncated: AdminPlainCatalogKey;
};

type Target = { readonly scope: 'user'; readonly userId: string } | { readonly scope: 'all' };

export function reportText(report: RateLimitResetReport, labels: RateLimitResetLabels, language: AdminLanguage): string {
  if (report.deleted === 0) return translateAdmin(language, labels.reportNone);
  const families = Object.entries(report.families)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([family, count]) => `${family} ${count.toLocaleString(language)}`)
    .join(' · ');
  const head = translateAdmin(language, labels.report, { count: report.deleted.toLocaleString(language) });
  return [`${head} (${families})`, report.truncated ? translateAdmin(language, labels.truncated) : null].filter((part) => part !== null).join(' ');
}

export function AdminRateLimitReset({
  target,
  labels,
  language,
  deps,
  onAnnounce,
}: {
  readonly target: Target;
  readonly labels: RateLimitResetLabels;
  readonly language: AdminLanguage;
  readonly deps: AdminDeps;
  readonly onAnnounce: (message: string, tone?: AnnouncementTone) => void;
}) {
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<RateLimitResetReport | null>(null);
  const action = useAdminAction<RateLimitResetReport>({ language, onAnnounce });

  const call = (reason: string | null): Promise<ApiResult<RateLimitResetReport>> =>
    target.scope === 'user' ? resetUserRateLimits({ ...deps, userId: target.userId, reason }) : resetAllRateLimits({ ...deps, reason });

  const confirm = async (reason: string | null) => {
    const served = await action.run({ call: () => call(reason), success: labels.done });
    if (served === null) return;
    setReport(served);
    setOpen(false);
  };

  return (
    <div className="grid justify-items-start gap-2" data-admin-rate-limits={target.scope}>
      <AdminButton
        tone="danger"
        disabled={!online}
        data={{ 'data-admin-rate-limits-open': target.scope }}
        onClick={() => {
          action.reset();
          setOpen(true);
        }}
      >
        {translateAdmin(language, labels.button)}
      </AdminButton>
      {report === null ? null : (
        <p className="text-caption" style={{ color: INK2 }} data-admin-rate-limits-report={String(report.deleted)}>
          {reportText(report, labels, language)}
        </p>
      )}
      {open ? (
        <AdminConfirmSheet
          language={language}
          title={translateAdmin(language, labels.title)}
          body={translateAdmin(language, labels.body)}
          confirmLabel={translateAdmin(language, labels.button)}
          tone="danger"
          motive={{ label: translateAdmin(language, 'admin.kit.motiveOptional'), minLength: 0, required: false }}
          busy={action.state.phase === 'running'}
          error={action.state.phase === 'error' ? action.state.message : null}
          onConfirm={(reason) => void confirm(reason)}
          onCancel={() => {
            action.reset();
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

const OPERATIONS_LABELS: RateLimitResetLabels = {
  button: 'admin.ops.rateLimits.button',
  title: 'admin.ops.rateLimits.sheetTitle',
  body: 'admin.ops.rateLimits.body',
  done: 'admin.ops.rateLimits.done',
  report: 'admin.ops.rateLimits.report',
  reportNone: 'admin.ops.rateLimits.reportNone',
  truncated: 'admin.ops.rateLimits.truncated',
};

/** La carte des opérations du serveur : « Réinitialiser toutes les limites », au rang d'administration. */
export function AdminOperationsRateLimits({ language, deps }: { readonly language: AdminLanguage; readonly deps: AdminDeps }) {
  const reach = useAdminReach();
  const announcer = useLiveAnnouncer();
  if (!reach.hasAdminRank) return null;
  return (
    <section className="grid gap-3" data-admin-ops-rate-limits aria-labelledby="admin-ops-rate-limits-title">
      <h2 id="admin-ops-rate-limits-title" className="text-body font-semibold" style={{ color: INK }}>
        {translateAdmin(language, 'admin.ops.rateLimits.title')}
      </h2>
      <article className="grid content-start gap-3 rounded-card p-4 md:p-5" style={{ backgroundColor: SURFACE, border: `1px solid ${EDGE}` }}>
        <p className="text-caption" style={{ color: INK2 }}>
          {translateAdmin(language, 'admin.ops.rateLimits.hint')}
        </p>
        <AdminRateLimitReset target={{ scope: 'all' }} labels={OPERATIONS_LABELS} language={language} deps={deps} onAnnounce={announcer.announce} />
      </article>
      <AdminAnnouncement text={announcer.text} tone={announcer.tone} />
    </section>
  );
}
