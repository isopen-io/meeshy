import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';

import type { CommunityAppearanceDomain } from '@meeshy/shared/types/community-appearance-pack';
import { PACK_LIMITS, PACK_PRICE_MAX } from '@meeshy/shared/types/content-pack';
import type { StickerPackDetail } from '@meeshy/shared/types/sticker-pack';
import { DEFAULT_AUTHOR_ACCENT } from '@meeshy/shared/utils/conversation-colors';

import { AdminInfoAlone } from '@/components/admin/admin-glyph';
import { AdminButton } from '@/components/admin/button';
import { AdminConfirmSheet } from '@/components/admin/confirm-sheet';
import { AdminEmptyState, AdminErrorState, AdminSkeleton } from '@/components/admin/states';
import { PackStickerArt } from '@/components/composer-pack-stickers';
import { DecorThumb } from '@/components/decor-stage';
import { useScheme } from '@/components/profile-banner-design';
import { unwrap } from '@/lib/api/client';
import {
  communityPacksPendingQueryKey,
  loadPending,
  loadPendingDesigns,
  loadPendingPacks,
  reviewAppearance,
  reviewPack,
  type CommunityAppearanceReview,
  type CommunityPackDomain,
} from '@/lib/api/community-packs-moderation';
import type { ConversationsDeps } from '@/lib/api/conversations';
import { apiDeps } from '@/lib/api/deps';
import type { ApiFailure } from '@/lib/api/http';
import { communityPackItemCountText, communityPacksModerationText } from '@/lib/community-packs/moderation-texts';
import type { AdminLanguage } from '@/lib/i18n-admin-catalog';
import { useOnline } from '@/lib/net/online';
import type { AnnouncementTone } from '@/lib/view/use-live-announcer';

/**
 * **LA MODÉRATION DES PACKS COMMUNAUTAIRES** (#12382) — sous l'écran des
 * signalements, monté pour `canModerateContent` seulement (la passerelle garde
 * les mêmes routes, fail-closed). Une file, une requête et une erreur PAR
 * DOMAINE : la panne d'un domaine ne cache pas les autres. Publier part
 * aussitôt, avec un prix facultatif pour l'apparence ; refuser passe par la
 * feuille de confirmation. Le contenu se voit avant de trancher.
 */
const INK2 = 'var(--color-ios-ink-2)';
const DOMAINS = ['sticker', 'wallpaper', 'avatar-ring', 'banner'] as const satisfies readonly CommunityPackDomain[];

type Announce = (message: string, tone?: AnnouncementTone) => void;
type Refusal = 'invalid' | 'self-review' | 'publication-refused' | 'not-found' | 'forbidden' | 'failed';

type PendingPack = {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly author: string;
  readonly itemCount: number;
  readonly stickers: StickerPackDetail['items'];
};

type Form = { readonly note: string; readonly price: string };

function refusalOf(failure: ApiFailure): Refusal {
  if (failure.code === 'STICKER_PACK_SELF_REVIEW' || failure.code === 'APPEARANCE_PACK_SELF_REVIEW') return 'self-review';
  if (failure.status === 422) return 'publication-refused';
  if (failure.status === 404) return 'not-found';
  if (failure.status === 400) return 'invalid';
  if (failure.status === 401 || failure.status === 403) return 'forbidden';
  return 'failed';
}

/** Ce que la passerelle accepterait, ou `null` : rien ne part d'un prix ou d'un mot hors bornes. */
function reviewOf(decision: 'approve' | 'reject', form: Form): CommunityAppearanceReview | null {
  const note = form.note.trim();
  const price = form.price.trim();
  if (note.length > PACK_LIMITS.maxReviewNoteLength) return null;
  const noted = { decision, ...(note === '' ? {} : { note }) };
  if (decision === 'reject' || price === '') return noted;
  const amount = Number(price);
  return Number.isInteger(amount) && amount >= 1 && amount <= PACK_PRICE_MAX ? { ...noted, price: amount } : null;
}

const loadQueue = async (deps: ConversationsDeps, domain: CommunityPackDomain): Promise<readonly PendingPack[]> =>
  domain === 'sticker'
    ? unwrap(await loadPendingPacks(deps)).map((pack) => ({ ...pack, stickers: pack.items }))
    : unwrap(await loadPending(deps, domain)).map((pack) => ({ ...pack, stickers: [] }));

function StickerPreview({ pack }: { readonly pack: PendingPack }) {
  const uid = useId();
  return (
    <ul data-community-pack-preview={pack.slug} className="grid grid-cols-4 gap-2 sm:grid-cols-6">
      {pack.stickers.map((item) => (
        <li key={item.key} role="img" aria-label={item.title} className="aspect-square">
          <PackStickerArt item={item} slots={{}} uid={`${uid}-${item.key}`} />
        </li>
      ))}
    </ul>
  );
}

function DesignPreview({ language, deps, domain, slug }: { readonly language: AdminLanguage; readonly deps: ConversationsDeps; readonly domain: CommunityAppearanceDomain; readonly slug: string }) {
  const scheme = useScheme();
  const query = useQuery({
    queryKey: ['admin', 'packs', domain, 'pending', slug, 'designs'],
    queryFn: async () => unwrap(await loadPendingDesigns(deps, domain, slug)),
    retry: false,
  });
  if (query.isPending) return <AdminSkeleton rows={1} language={language} />;
  if (query.isError) {
    return <AdminErrorState language={language} message={communityPacksModerationText(language, 'preview.failed')} retrying={query.isFetching} onRetry={() => void query.refetch()} />;
  }
  return (
    <ul data-community-pack-preview={slug} className={`grid gap-2 ${domain === 'banner' ? 'grid-cols-2' : 'grid-cols-3 sm:grid-cols-5'}`}>
      {query.data.map((item) => (
        <li key={item.key} role="img" aria-label={item.key}>
          <DecorThumb item={item} accent={DEFAULT_AUTHOR_ACCENT} scheme={scheme} />
        </li>
      ))}
    </ul>
  );
}

function PendingRow({
  language,
  deps,
  domain,
  pack,
  onAnnounce,
}: {
  readonly language: AdminLanguage;
  readonly deps: ConversationsDeps;
  readonly domain: CommunityPackDomain;
  readonly pack: PendingPack;
  readonly onAnnounce: Announce;
}) {
  const queryClient = useQueryClient();
  const online = useOnline();
  const [form, setForm] = useState<Form>({ note: '', price: '' });
  const [previewing, setPreviewing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deciding, setDeciding] = useState<'approve' | 'reject' | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const id = `${domain}:${pack.slug}`;

  const refuse = (next: Refusal): void => {
    setRefusal(next);
    onAnnounce(communityPacksModerationText(language, `refusal.${next}`), 'error');
  };

  const decide = async (decision: 'approve' | 'reject'): Promise<void> => {
    setConfirming(false);
    const review = reviewOf(decision, form);
    if (review === null) {
      refuse('invalid');
      return;
    }
    setDeciding(decision);
    const result = domain === 'sticker' ? await reviewPack(deps, pack.slug, review) : await reviewAppearance(deps, domain, pack.slug, review);
    setDeciding(null);
    if (!result.ok) {
      refuse(refusalOf(result));
      return;
    }
    setRefusal(null);
    onAnnounce(communityPacksModerationText(language, decision === 'approve' ? 'done.approved' : 'done.rejected'));
    void queryClient.invalidateQueries({ queryKey: communityPacksPendingQueryKey(domain), exact: true });
  };

  const field = (key: keyof Form) => (
    <label className="grid gap-1 text-caption">
      <span style={{ color: INK2 }}>{communityPacksModerationText(language, `field.${key}`)}</span>
      <input
        name={key}
        type="text"
        {...(key === 'price' ? { inputMode: 'numeric' as const } : {})}
        value={form[key]}
        onInput={(event) => {
          const { value } = event.currentTarget;
          setForm((current) => ({ ...current, [key]: value }));
        }}
        className="min-h-11 rounded-lg px-3"
        style={{ backgroundColor: 'var(--color-ios-fill)' }}
      />
    </label>
  );

  return (
    <li data-community-pack-pending={id} className="grid gap-2 rounded-2xl p-3" style={{ backgroundColor: 'var(--color-ios-card)' }}>
      <div className="grid gap-0.5">
        <span className="font-semibold">{pack.name}</span>
        {pack.description === '' ? null : <span>{pack.description}</span>}
        <span className="text-caption" style={{ color: INK2 }}>
          {[communityPacksModerationText(language, 'by', { author: pack.author }), communityPackItemCountText(language, pack.itemCount)].join(' · ')}
        </span>
      </div>
      {!previewing ? (
        <div>
          <AdminButton data={{ 'data-community-pack-preview-open': id }} onClick={() => setPreviewing(true)}>
            {communityPacksModerationText(language, 'preview')}
          </AdminButton>
        </div>
      ) : domain === 'sticker' ? (
        <StickerPreview pack={pack} />
      ) : (
        <DesignPreview language={language} deps={deps} domain={domain} slug={pack.slug} />
      )}
      {domain === 'sticker' ? null : field('price')}
      {field('note')}
      {refusal === null ? null : (
        <p role="alert" data-community-pack-refusal={refusal} className="text-caption" style={{ color: 'var(--color-error)' }}>
          {communityPacksModerationText(language, `refusal.${refusal}`)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <AdminButton tone="primary" busy={deciding === 'approve'} disabled={deciding === 'reject' || !online} data={{ 'data-community-pack-approve': id }} onClick={() => void decide('approve')}>
          {communityPacksModerationText(language, 'approve')}
        </AdminButton>
        <AdminButton tone="danger" busy={deciding === 'reject'} disabled={deciding === 'approve' || !online} data={{ 'data-community-pack-reject': id }} onClick={() => setConfirming(true)}>
          {communityPacksModerationText(language, 'reject')}
        </AdminButton>
      </div>
      {confirming ? (
        <AdminConfirmSheet
          language={language}
          title={communityPacksModerationText(language, 'confirm.reject.title', { name: pack.name })}
          body={communityPacksModerationText(language, 'confirm.reject.body')}
          confirmLabel={communityPacksModerationText(language, 'reject')}
          tone="danger"
          busy={deciding === 'reject'}
          onConfirm={() => void decide('reject')}
          onCancel={() => setConfirming(false)}
        />
      ) : null}
    </li>
  );
}

function DomainQueue({ language, deps, domain, onAnnounce }: { readonly language: AdminLanguage; readonly deps: ConversationsDeps; readonly domain: CommunityPackDomain; readonly onAnnounce: Announce }) {
  const queue = useQuery({ queryKey: communityPacksPendingQueryKey(domain), queryFn: () => loadQueue(deps, domain), retry: false });
  const title = communityPacksModerationText(language, `domain.${domain}`);
  return (
    <section data-community-packs-domain={domain} aria-label={title} className="grid gap-2">
      <h3 className="text-body font-semibold">{title}</h3>
      {queue.isPending ? (
        <AdminSkeleton rows={2} language={language} />
      ) : queue.data === undefined ? (
        <div data-community-pack-domain-error={domain}>
          <AdminErrorState language={language} message={communityPacksModerationText(language, 'load.failed')} retrying={queue.isFetching} onRetry={() => void queue.refetch()} />
        </div>
      ) : queue.data.length === 0 ? (
        <AdminEmptyState title={communityPacksModerationText(language, 'pendingEmpty')} glyph="checkCircle" data={{ 'data-community-pack-pending-empty': domain }} />
      ) : (
        <ul className="grid gap-2">
          {queue.data.map((pack) => (
            <PendingRow key={pack.slug} language={language} deps={deps} domain={domain} pack={pack} onAnnounce={onAnnounce} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function AdminCommunityPacksModerationPanel({ language, deps, onAnnounce }: { readonly language: AdminLanguage; readonly deps: ConversationsDeps; readonly onAnnounce: Announce }) {
  return (
    <div className="grid gap-6">
      {DOMAINS.map((domain) => (
        <DomainQueue key={domain} language={language} deps={deps} domain={domain} onAnnounce={onAnnounce} />
      ))}
    </div>
  );
}

export default function AdminCommunityPacksModerationBlock({ language, onAnnounce, deps = apiDeps }: { readonly language: AdminLanguage; readonly onAnnounce: Announce; readonly deps?: ConversationsDeps }) {
  return (
    <div className="grid gap-4" data-admin-community-packs-moderation-block>
      <AdminInfoAlone question={communityPacksModerationText(language, 'title')} text={communityPacksModerationText(language, 'hint')} anchor="community-packs-moderation" />
      <AdminCommunityPacksModerationPanel language={language} deps={deps} onAnnounce={onAnnounce} />
    </div>
  );
}
