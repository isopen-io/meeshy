import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { parseLens } from '@meeshy/shared/types/lens-format';

import { AdminInfoAlone } from '@/components/admin/admin-glyph';
import { AdminButton } from '@/components/admin/button';
import { AdminConfirmSheet } from '@/components/admin/confirm-sheet';
import { AdminOverflowMenu } from '@/components/admin/overflow-menu';
import { AdminEmptyState, AdminErrorState, AdminLoading, AdminSkeleton } from '@/components/admin/states';
import type { ConversationsDeps } from '@/lib/api/conversations';
import { apiDeps } from '@/lib/api/deps';
import {
  LENS_PENDING_QUERY_KEY,
  LENS_PUBLISHED_QUERY_KEY,
  loadLensDocument,
  loadLensPending,
  loadPublishedLenses,
  restoreLens,
  reviewLens,
  withdrawLens,
  type LensPack,
  type LensReview,
} from '@/lib/api/lens-packs';
import type { AdminLanguage } from '@/lib/i18n-admin-catalog';
import { useOnline } from '@/lib/net/online';
import { lensModerationText } from '@/lib/lens-packs/moderation-texts';
import type { AnnouncementTone } from '@/lib/view/use-live-announcer';
import { lensReviewRefusalOf, reviewOfApproval, type ApprovalForm, type LensReviewRefusal } from '@/lib/lens-packs/review-form';

/**
 * **LA MODÉRATION DES LENS** (W16, #11322) — sous l'écran des signalements,
 * monté pour `canModerateContent` seulement (la passerelle garde les mêmes
 * routes, fail-closed). La file (`GET /packs/lens/pending`), le document servi
 * (`GET /packs/lens/:slug/document`, relu par `parseLens`), publier en fixant
 * la fenêtre et les communautés ou refuser avec un mot
 * (`POST /packs/lens/:slug/review`), et retirer une lens publiée
 * (`POST /packs/lens/:slug/withdraw`), puis la rétablir (`POST
 * /packs/lens/:slug/restore`, #12321) : retirée pendant la visite, ou par son
 * nom — la passerelle ne liste pas les lens retirées. Ses installations
 * retirées ne reviennent pas, et l'écran le dit. Chaque geste est journalisé par la
 * passerelle avant d'agir (famille « Packs » du journal). Le géo-créneau, le
 * prix et le crédit n'existent pas ici (#11251).
 *
 * **LE DESTRUCTIF SE CONFIRME** (#25534) : « Refuser » ouvre la feuille de
 * confirmation du kit ; « Retirer » vit derrière le ⋯ de sa ligne, et le mot au
 * partenaire s'écrit dans la feuille, plus en ligne. Rien ne part avant
 * « Confirmer », et hors ligne les gestes sont fermés.
 */
const INK2 = 'var(--color-ios-ink-2)';

type Outcome = {
  readonly slug: string;
  readonly refusal?: LensReviewRefusal | 'invalid';
  readonly restoring?: true;
};

type Announce = (message: string, tone?: AnnouncementTone) => void;

type Confirming = { readonly kind: 'withdraw'; readonly pack: LensPack } | { readonly kind: 'reject'; readonly pack: LensPack; readonly review: LensReview };

function DocumentSummary({ language, deps, slug }: { readonly language: AdminLanguage; readonly deps: ConversationsDeps; readonly slug: string }) {
  const query = useQuery({
    queryKey: ['admin', 'lens', 'document', slug],
    queryFn: async () => {
      const result = await loadLensDocument(deps, slug);
      if (!result.ok) throw new Error(result.error);
      return parseLens(result.data);
    },
    retry: false,
  });
  if (query.isPending) {
    return (
      <div data-lens-document-summary="loading">
        <AdminLoading language={language}>
          <div className="h-4 w-48 max-w-full rounded-chip" style={{ backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-3) 12%, transparent)' }} />
        </AdminLoading>
      </div>
    );
  }
  const parsed = query.data;
  if (parsed === undefined || parsed.status !== 'ok') {
    return (
      <p data-lens-document-summary="unreadable" className="text-caption" style={{ color: 'var(--color-error)' }}>
        {lensModerationText(language, 'documentUnreadable')}
      </p>
    );
  }
  const { lens } = parsed;
  return (
    <p data-lens-document-summary="ok" className="text-caption" style={{ color: INK2 }}>
      {lensModerationText(language, 'documentSummary', {
        layers: String(lens.layers.length),
        kinds: [...new Set(lens.layers.map((layer) => layer.kind))].join(', '),
        triggers: String(lens.triggers.length),
        surfaces: lens.surfaces.join(', '),
      })}
    </p>
  );
}

const EMPTY_FORM: ApprovalForm = { startsAt: '', endsAt: '', communities: '', note: '' };

function PendingRow({
  language,
  deps,
  pack,
  busy,
  online,
  outcome,
  onReview,
  onReject,
}: {
  readonly language: AdminLanguage;
  readonly deps: ConversationsDeps;
  readonly pack: LensPack;
  readonly busy: LensReview['decision'] | null;
  readonly online: boolean;
  readonly outcome: Outcome | null;
  readonly onReview: (review: LensReview | null) => void;
  readonly onReject: (review: LensReview) => void;
}) {
  const [form, setForm] = useState<ApprovalForm>(EMPTY_FORM);
  const [showDocument, setShowDocument] = useState(false);
  const field = (key: keyof ApprovalForm, type: string) => (
    <label className="grid gap-1 text-caption">
      <span style={{ color: INK2 }}>{lensModerationText(language, `field.${key}`)}</span>
      <input
        name={key}
        type={type}
        value={form[key]}
        onInput={(event) => setForm({ ...form, [key]: event.currentTarget.value })}
        className="min-h-11 rounded-lg px-3"
        style={{ backgroundColor: 'var(--color-ios-fill)' }}
      />
    </label>
  );
  return (
    <li data-lens-pending={pack.slug} className="grid gap-2 rounded-2xl p-3" style={{ backgroundColor: 'var(--color-ios-card)' }}>
      <div className="grid gap-0.5">
        <span className="font-semibold">{pack.name}</span>
        <span className="text-caption" style={{ color: INK2 }}>
          {[lensModerationText(language, 'by', { author: pack.author }), ...(pack.cost === null ? [] : [lensModerationText(language, 'cost', { cost: pack.cost })])].join(' · ')}
        </span>
      </div>
      {showDocument ? (
        <DocumentSummary language={language} deps={deps} slug={pack.slug} />
      ) : (
        <div>
          <AdminButton data={{ 'data-lens-document-open': pack.slug }} onClick={() => setShowDocument(true)}>
            {lensModerationText(language, 'document')}
          </AdminButton>
        </div>
      )}
      {field('startsAt', 'datetime-local')}
      {field('endsAt', 'datetime-local')}
      {field('communities', 'text')}
      {field('note', 'text')}
      {outcome?.refusal === undefined ? null : (
        <p role="alert" data-lens-refusal={outcome.refusal} className="text-caption" style={{ color: 'var(--color-error)' }}>
          {lensModerationText(language, outcome.refusal === 'invalid' ? 'invalid' : `refusal.${outcome.refusal}`)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <AdminButton
          tone="primary"
          busy={busy === 'approve'}
          disabled={busy === 'reject' || !online}
          data={{ 'data-lens-approve': pack.slug }}
          onClick={() => {
            const approval = reviewOfApproval(form);
            onReview(approval.ok ? approval.review : null);
          }}
        >
          {lensModerationText(language, 'approve')}
        </AdminButton>
        <AdminButton
          tone="danger"
          busy={busy === 'reject'}
          disabled={busy === 'approve' || !online}
          data={{ 'data-lens-reject': pack.slug }}
          onClick={() => onReject({ decision: 'reject', ...(form.note.trim() === '' ? {} : { note: form.note.trim() }) })}
        >
          {lensModerationText(language, 'reject')}
        </AdminButton>
      </div>
    </li>
  );
}

export function AdminLensModerationPanel({ language, deps, onAnnounce }: { readonly language: AdminLanguage; readonly deps: ConversationsDeps; readonly onAnnounce: Announce }) {
  const queryClient = useQueryClient();
  const pending = useQuery({
    queryKey: LENS_PENDING_QUERY_KEY,
    queryFn: async () => {
      const result = await loadLensPending(deps);
      if (!result.ok) throw new Error(result.error);
      return result.data;
    },
    retry: false,
  });
  const published = useQuery({
    queryKey: LENS_PUBLISHED_QUERY_KEY,
    queryFn: async () => {
      const result = await loadPublishedLenses(deps);
      if (!result.ok) throw new Error(result.error);
      return result.data;
    },
    retry: false,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<LensReview['decision'] | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const online = useOnline();
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const [withdrawn, setWithdrawn] = useState<readonly LensPack[]>([]);
  const [restoreSlug, setRestoreSlug] = useState('');

  const refuse = (next: Outcome & { readonly refusal: LensReviewRefusal }): void => {
    setOutcome(next);
    onAnnounce(lensModerationText(language, `refusal.${next.refusal}`), 'error');
  };

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: LENS_PENDING_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: LENS_PUBLISHED_QUERY_KEY });
  };

  const review = async (slug: string, decision: LensReview | null): Promise<void> => {
    if (decision === null) {
      setOutcome({ slug, refusal: 'invalid' });
      return;
    }
    setBusy(slug);
    setDeciding(decision.decision);
    const result = await reviewLens(deps, slug, decision);
    setBusy(null);
    setDeciding(null);
    if (!result.ok) {
      refuse({ slug, refusal: lensReviewRefusalOf(result) });
      return;
    }
    setOutcome(null);
    onAnnounce(lensModerationText(language, decision.decision === 'approve' ? 'done.approved' : 'done.rejected'));
    refresh();
  };

  const withdraw = async (slug: string, note: string | undefined): Promise<void> => {
    setBusy(slug);
    const result = await withdrawLens(deps, slug, note);
    setBusy(null);
    setConfirming(null);
    if (!result.ok) {
      refuse({ slug, refusal: lensReviewRefusalOf(result) });
      return;
    }
    setOutcome(null);
    onAnnounce(lensModerationText(language, 'done.withdrawn'));
    setWithdrawn([result.data, ...withdrawn.filter((pack) => pack.slug !== slug)]);
    refresh();
  };

  const restore = async (rawSlug: string): Promise<void> => {
    const slug = rawSlug.trim();
    if (slug === '') return;
    setBusy(slug);
    const result = await restoreLens(deps, slug);
    setBusy(null);
    if (!result.ok) {
      refuse({ slug, refusal: lensReviewRefusalOf(result), restoring: true });
      return;
    }
    setOutcome(null);
    onAnnounce(lensModerationText(language, 'done.restored'));
    setWithdrawn(withdrawn.filter((pack) => pack.slug !== slug));
    setRestoreSlug('');
    refresh();
  };

  if (pending.isPending) return <AdminSkeleton rows={3} language={language} />;
  if (pending.isError) {
    return (
      <div data-lens-moderation-error>
        <AdminErrorState language={language} message={lensModerationText(language, 'load.failed')} retrying={pending.isFetching} onRetry={() => void pending.refetch()} />
      </div>
    );
  }

  return (
    <div className="grid gap-4" data-lens-moderation>
      <section aria-label={lensModerationText(language, 'pending')} className="grid gap-2">
        <h3 className="text-body font-semibold">{lensModerationText(language, 'pending')}</h3>
        {pending.data.length === 0 ? (
          <AdminEmptyState title={lensModerationText(language, 'pendingEmpty')} glyph="checkCircle" data={{ 'data-lens-pending-empty': '' }} />
        ) : (
          <ul className="grid gap-2">
            {pending.data.map((pack) => (
              <PendingRow
                key={pack.slug}
                language={language}
                deps={deps}
                pack={pack}
                busy={busy === pack.slug ? deciding : null}
                online={online}
                outcome={outcome?.slug === pack.slug ? outcome : null}
                onReview={(decision) => void review(pack.slug, decision)}
                onReject={(decision) => setConfirming({ kind: 'reject', pack, review: decision })}
              />
            ))}
          </ul>
        )}
      </section>
      <section aria-label={lensModerationText(language, 'published')} className="grid gap-2">
        <h3 className="text-body font-semibold">{lensModerationText(language, 'published')}</h3>
        {published.isPending ? (
          <div data-lens-published-loading>
            <AdminSkeleton rows={2} language={language} />
          </div>
        ) : published.isError ? (
          <div data-lens-published-error>
            <AdminErrorState language={language} message={lensModerationText(language, 'load.publishedFailed')} retrying={published.isFetching} onRetry={() => void published.refetch()} />
          </div>
        ) : published.data.length === 0 ? (
          <AdminEmptyState title={lensModerationText(language, 'publishedEmpty')} data={{ 'data-lens-published-empty': '' }} />
        ) : (
          <ul className="grid gap-2">
            {published.data.map((pack) => (
              <li key={pack.slug} data-lens-published={pack.slug} className="grid gap-2 rounded-2xl p-3" style={{ backgroundColor: 'var(--color-ios-card)' }}>
                <span className="font-semibold">{pack.name}</span>
                {outcome?.slug === pack.slug && outcome.restoring === undefined && outcome.refusal !== undefined && outcome.refusal !== 'invalid' ? (
                  <p role="alert" data-lens-refusal={outcome.refusal} className="text-caption" style={{ color: 'var(--color-error)' }}>
                    {lensModerationText(language, `refusal.${outcome.refusal}`)}
                  </p>
                ) : null}
                <div className="flex justify-end">
                  <AdminOverflowMenu
                    language={language}
                    label={lensModerationText(language, 'more', { name: pack.name })}
                    title={pack.name}
                    disabled={!online || busy === pack.slug}
                    anchor={pack.slug}
                    items={[{ id: 'withdraw', label: lensModerationText(language, 'withdraw'), tone: 'danger', glyph: 'eyeSlash', data: { 'data-lens-withdraw': pack.slug }, onSelect: () => setConfirming({ kind: 'withdraw', pack }) }]}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label={lensModerationText(language, 'withdrawn')} className="grid gap-2">
        <h3 className="text-body font-semibold">{lensModerationText(language, 'withdrawn')}</h3>
        <p data-lens-withdrawn-hint className="text-caption" style={{ color: INK2 }}>
          {lensModerationText(language, 'withdrawnHint')}
        </p>
        {outcome?.restoring === true && outcome.refusal !== undefined && outcome.refusal !== 'invalid' ? (
          <p role="alert" data-lens-refusal={outcome.refusal} className="text-caption" style={{ color: 'var(--color-error)' }}>
            {lensModerationText(language, `refusal.${outcome.refusal}`)}
          </p>
        ) : null}
        {withdrawn.length === 0 ? null : (
          <ul className="grid gap-2">
            {withdrawn.map((pack) => (
              <li key={pack.slug} data-lens-withdrawn={pack.slug} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl p-3" style={{ backgroundColor: 'var(--color-ios-card)' }}>
                <span className="font-semibold">{pack.name}</span>
                <AdminButton busy={busy === pack.slug} data={{ 'data-lens-restore': pack.slug }} onClick={() => void restore(pack.slug)}>
                  {lensModerationText(language, 'restore')}
                </AdminButton>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid flex-1 gap-1 text-caption">
            <span style={{ color: INK2 }}>{lensModerationText(language, 'field.restoreSlug')}</span>
            <input
              name="restoreSlug"
              data-lens-restore-slug
              value={restoreSlug}
              onInput={(event) => setRestoreSlug(event.currentTarget.value)}
              className="min-h-11 rounded-lg px-3"
              style={{ backgroundColor: 'var(--color-ios-fill)' }}
            />
          </label>
          <AdminButton
            busy={restoreSlug.trim() !== '' && busy === restoreSlug.trim()}
            disabled={restoreSlug.trim() === ''}
            data={{ 'data-lens-restore-by-slug': '' }}
            onClick={() => void restore(restoreSlug)}
          >
            {lensModerationText(language, 'restore')}
          </AdminButton>
        </div>
      </section>
      {confirming === null ? null : (
        <AdminConfirmSheet
          language={language}
          title={lensModerationText(language, `confirm.${confirming.kind}.title`, { name: confirming.pack.name })}
          body={lensModerationText(language, `confirm.${confirming.kind}.body`)}
          confirmLabel={lensModerationText(language, confirming.kind)}
          tone="danger"
          {...(confirming.kind === 'withdraw' ? { motive: { label: lensModerationText(language, 'field.note'), minLength: 0, required: false, kind: 'note' as const } } : {})}
          busy={busy === confirming.pack.slug}
          onConfirm={(note) => {
            if (confirming.kind === 'reject') {
              setConfirming(null);
              void review(confirming.pack.slug, confirming.review);
              return;
            }
            void withdraw(confirming.pack.slug, note === null || note === '' ? undefined : note);
          }}
          onCancel={() => setConfirming(null)}
        />
      )}
    </div>
  );
}

export default function AdminLensModerationBlock({
  language,
  onAnnounce,
  deps = apiDeps,
}: {
  readonly language: AdminLanguage;
  readonly onAnnounce: Announce;
  readonly deps?: ConversationsDeps;
}) {
  return (
    <div className="grid gap-4" data-admin-lens-moderation-block>
      <AdminInfoAlone question={lensModerationText(language, 'title')} text={lensModerationText(language, 'hint')} anchor="lens-moderation" />
      <AdminLensModerationPanel language={language} deps={deps} onAnnounce={onAnnounce} />
    </div>
  );
}
