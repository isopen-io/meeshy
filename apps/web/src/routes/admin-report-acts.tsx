import type { QueryKey } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';

import type { AdminReportAction } from '@meeshy/shared/types/admin-publication-states';

import type { AdminGlyphName } from '@/components/admin/admin-glyph';
import { AdminConfirmSheet } from '@/components/admin/confirm-sheet';
import { AdminOverflowMenu, type AdminOverflowItem } from '@/components/admin/overflow-menu';
import { INK2 } from '@/components/admin/tone';
import { reportActsFor, reportTargetsViewer, type ReportTarget } from '@/lib/admin/report-acts';
import { useAdminAction } from '@/lib/admin/use-admin-action';
import type { AdminDeps } from '@/lib/api/admin';
import { actOnAdminReport, type AdminReportActResult } from '@/lib/api/admin-post-gestures';
import { ADMIN_REPORTS_LISTS_KEY, ADMIN_REPORTS_SIBLINGS_KEY, ADMIN_REPORTS_STATS_KEY } from '@/lib/api/admin-reports';
import { apiDeps } from '@/lib/api/deps';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import { translateAdmin, type AdminLanguage } from '@/lib/i18n-admin-catalog';
import { useOnline } from '@/lib/net/online';
import type { AnnouncementTone } from '@/lib/view/use-live-announcer';

/**
 * **UN SIGNALEMENT SE TRAITE EN UN GESTE** (#10394) — sur la ligne de la file, sur le
 * tableau de bord et dans la fiche d'un signalement : « Mettre hors ligne », « Mettre en
 * privé » (une publication ou une story), « Retirer le commentaire », « Classer ». Un
 * appui, puis la confirmation (motif sauf au rang souverain) : l'action sur le contenu et
 * la clôture du dossier partent ensemble. La ligne se dit traitée tout de suite ; un refus
 * la rend.
 *
 * Un signalement qui vise le LECTEUR (son compte, sa publication, son commentaire) ne se
 * traite pas par lui (#10458) : les boutons restent, désactivés, et le motif se lit à
 * côté — la passerelle refuse de toute façon (`SELF_MODERATION`).
 */
const MOTIVE_MIN = 3;

const QUEUE_KEYS: readonly QueryKey[] = [ADMIN_REPORTS_LISTS_KEY, ADMIN_REPORTS_STATS_KEY, ADMIN_REPORTS_SIBLINGS_KEY, ['admin', 'dash'], ['admin', 'posts']];

type ReportActsProps = {
  readonly language: AdminLanguage;
  readonly report: { readonly id: string; readonly status: string | null } & ({ readonly reportedType: string | null } | ReportTarget);
  readonly onAnnounce: (message: string, tone?: AnnouncementTone) => void;
  readonly optimistic?: { readonly key: QueryKey; readonly apply: (before: unknown, action: AdminReportAction) => unknown };
  readonly extraInvalidate?: readonly QueryKey[];
  readonly deps?: AdminDeps;
};

export type ReportActs = {
  readonly items: readonly AdminOverflowItem[];
  readonly mine: boolean;
  readonly selfId: string;
  readonly self: ReactNode;
  readonly sheet: ReactNode;
};

const ACT_GLYPH: Readonly<Record<AdminReportAction, AdminGlyphName>> = {
  'take-offline': 'eyeSlash',
  'make-private': 'lock',
  'remove-comment': 'trash',
  dismiss: 'prohibit',
};

export function useReportActs({ language, report, onAnnounce, optimistic, extraInvalidate = [], deps = apiDeps }: ReportActsProps): ReportActs {
  const online = useOnline();
  const session = useStore(sessionStore, (state) => state.session);
  const selfId = useId();
  const [pending, setPending] = useState<AdminReportAction | null>(null);
  const action = useAdminAction<AdminReportActResult>({ language, onAnnounce });
  const acts = reportActsFor(report);
  const mine = 'reportedEntityId' in report && reportTargetsViewer(report, resolveViewer({ source: deps.source, session }).id);

  const close = () => {
    setPending(null);
    action.reset();
  };

  const run = async (act: AdminReportAction, motive: string | null) => {
    const done = await action.run({
      call: () => actOnAdminReport({ ...deps, reportId: report.id, action: act, reason: motive }),
      success: 'admin.gesture.report.done',
      ...(optimistic === undefined ? {} : { optimistic: { key: optimistic.key, apply: (before: unknown) => optimistic.apply(before, act) } }),
      invalidate: [...QUEUE_KEYS, ...extraInvalidate],
    });
    if (done !== null) close();
  };

  const items: readonly AdminOverflowItem[] = acts.map((act) => ({
    id: `act-${act}`,
    label: translateAdmin(language, `admin.gesture.report.${act}`),
    glyph: ACT_GLYPH[act],
    ...(act === 'take-offline' || act === 'remove-comment' ? { tone: 'danger' as const } : {}),
    disabled: !online || mine,
    data: { 'data-admin-report-act': act },
    onSelect: () => setPending(act),
  }));

  const self =
    acts.length > 0 && mine ? (
      <span id={selfId} data-admin-report-self className="basis-full text-caption" style={{ color: INK2 }}>
        {translateAdmin(language, 'admin.gesture.report.self')}
      </span>
    ) : null;

  const sheet =
    pending === null ? null : (
      <AdminConfirmSheet
        language={language}
        title={translateAdmin(language, `admin.gesture.report.${pending}.title`)}
        body={translateAdmin(language, pending === 'dismiss' ? 'admin.gesture.report.dismiss.body' : 'admin.gesture.report.body')}
        confirmLabel={translateAdmin(language, `admin.gesture.report.${pending}`)}
        tone={pending === 'dismiss' ? 'primary' : 'danger'}
        motive={{ label: translateAdmin(language, 'admin.gesture.motive'), minLength: MOTIVE_MIN, required: true }}
        busy={action.state.phase === 'running'}
        error={action.state.phase === 'error' ? action.state.message : null}
        onConfirm={(motive) => void run(pending, motive)}
        onCancel={close}
      />
    );

  return { items, mine: acts.length > 0 && mine, selfId, self, sheet };
}

export function AdminReportActBar(props: ReportActsProps) {
  const { language, report } = props;
  const online = useOnline();
  const acts = useReportActs(props);
  if (acts.items.length === 0) return acts.sheet;
  return (
    <div
      {...(acts.mine ? { 'aria-describedby': acts.selfId } : {})}
      data-admin-report-acts={report.id}
      className="flex flex-wrap items-center justify-end gap-1.5"
    >
      <AdminOverflowMenu language={language} label={translateAdmin(language, 'admin.gesture.report.group')} title={translateAdmin(language, 'admin.gesture.report.group')} items={acts.items} disabled={!online} />
      {acts.self}
      {acts.sheet}
    </div>
  );
}
