import { relationLevelIfAtLeast } from '@meeshy/shared/types/relation';
import { useQuery } from '@tanstack/react-query';
import { memo, useRef, useState } from 'react';
import * as conversationsEndpoints from '@meeshy/shared/api/endpoints/conversations';

import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { MeeshySkeleton } from '@/components/kit/meeshy-skeleton';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import type { ConversationsDeps } from '@/lib/api/conversations';
import type { PersonSummary } from '@/lib/api/friend-requests';
import { relationLinksQueryOptions, relationRaiseGateQueryOptions, type RelationDeps } from '@/lib/api/relations';
import { watchRealtime, type WatchRealtime } from '@/lib/api/watch-realtime';
import { translateCircles, type CirclesCatalogKey } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { cachedDirectWith } from '@/lib/mood/reply';
import { togetherStore, type TogetherInviteOutcome, type TogetherStoreApi } from '@/lib/together/together-live';
import { useTogetherClient } from '@/lib/together/use-together-client';
import { useCirclesCatalog } from '@/lib/use-circles-catalog';
import { layerMotion, useLayerPresence } from '@/lib/view/dialog-exit';

import { BRAND, BRAND_INK, BRAND_SOFT, FOCUS, INK, INK_2 } from './user-profile-style';

/**
 * **REGARDER OU ÉCOUTER ENSEMBLE, DEPUIS LA FICHE D'UN PROCHE** (#17055, sous-lot
 * web de #17011) — la fiche porte déjà les outils du cercle (Bring, talkie) : on y
 * choisit une vidéo ou un audio de NOTRE conversation directe, un toucher invite.
 *
 * - **Présent dès Proche** : le niveau vient du MÊME cache que la ligne du cercle
 *   (`GET /relations`), complété par la porte du lien (`GET /relations/:userId`,
 *   `accessLevel`) : entre deux comptes de l'équipe, Sang sans lien (#16623, #18817),
 *   comme le serveur l'accepte. Sous Proche, rien. Le serveur rejuge à chaque invitation ;
 *   un `TOGETHER_NOT_ALLOWED` se dit d'une phrase neutre, jamais par sa raison.
 * - **Les médias** sont ceux de la galerie de la conversation, servie par la passerelle
 *   au seul membre, les plus récents d'abord.
 * - Sans conversation directe connue, ou sans média : une phrase qui invite à en
 *   envoyer un, jamais une liste vide.
 */

const SHOWN = 6;

const OUTCOME_NOTICE = {
  invited: 'together.outcome.invited',
  'not-allowed': 'together.outcome.notAllowed',
  'rate-limited': 'together.outcome.rateLimited',
  offline: 'together.outcome.offline',
  failed: 'together.outcome.failed',
} as const satisfies Readonly<Record<TogetherInviteOutcome, CirclesCatalogKey>>;

/** Une pièce telle que la galerie de la conversation la sert (`GET /conversations/:id/attachments`). */
export type ListedAttachment = {
  readonly id: string;
  readonly originalName: string;
  readonly mimeType: string;
  readonly createdAt?: string;
  readonly isViewOnce?: boolean;
  readonly isBlurred?: boolean;
  readonly isEncrypted?: boolean;
};

export type TogetherPiece = { readonly attachment: ListedAttachment; readonly media: 'video' | 'audio'; readonly at: number };

const mediaOf = (attachment: ListedAttachment): 'video' | 'audio' | null => {
  const mime = attachment.mimeType.toLowerCase();
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return null;
};

const isListed = (raw: unknown): raw is ListedAttachment => {
  const candidate = raw as Partial<ListedAttachment> | null;
  return typeof candidate === 'object' && candidate !== null && typeof candidate.id === 'string' && typeof candidate.originalName === 'string' && typeof candidate.mimeType === 'string';
};

/** Les vidéos et audios lisibles ensemble, les plus récents d'abord, dédoublonnés. */
export function togetherPieces(attachments: readonly ListedAttachment[]): readonly TogetherPiece[] {
  const seen = new Set<string>();
  return attachments
    .flatMap((attachment): readonly TogetherPiece[] => {
      const media = mediaOf(attachment);
      if (media === null || seen.has(attachment.id) || attachment.isViewOnce === true || attachment.isEncrypted === true) return [];
      seen.add(attachment.id);
      return [{ attachment, media, at: new Date(attachment.createdAt ?? 0).getTime() || 0 }];
    })
    .sort((left, right) => right.at - left.at)
    .slice(0, SHOWN);
}

export const ProfileTogetherRowView = memo(function ProfileTogetherRowView({
  language,
  name,
  pieces,
  onInvite,
  inviting = null,
  loading = false,
}: {
  readonly language: InterfaceLanguage;
  readonly name: string;
  readonly pieces: readonly TogetherPiece[] | null;
  readonly loading?: boolean;
  readonly onInvite: (piece: TogetherPiece) => void;
  readonly inviting?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const list = useLayerPresence(open ? true : null);
  return (
    <div data-together-row="" className="grid gap-2 rounded-card px-3.5 py-3" style={{ backgroundColor: BRAND_SOFT }}>
      <button
        type="button"
        data-together-open=""
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`btn-press grid place-items-center rounded-chip px-4 text-body font-bold ${FOCUS} ${BRAND_INK}`}
        style={{ minHeight: 52, border: `1.5px solid ${BRAND}`, outlineColor: BRAND }}
      >
        <span>
          <span aria-hidden="true">🎬 </span>
          {translateCircles(language, 'together.row.title')}
        </span>
      </button>
      {list.value === null ? null : (
        <div data-together-list="" className="grid gap-2" {...layerMotion(list.leaving)}>
          {loading ? (
            <div role="status" aria-label={translateCircles(language, 'together.row.title')} className="grid gap-2">
              <MeeshySkeleton shape={{ kind: 'line', height: 44 }} />
              <MeeshySkeleton shape={{ kind: 'line', height: 44 }} />
            </div>
          ) : pieces === null || pieces.length === 0 ? (
            <p data-together-empty="" className="text-caption" style={{ color: INK_2 }}>
              {translateCircles(language, 'together.row.empty')}
            </p>
          ) : (
            <>
              <p className="text-caption" style={{ color: INK_2 }}>
                {translateCircles(language, 'together.row.explain', { name })}
              </p>
              <ul className="grid gap-1">
                {pieces.map((piece) => (
                  <li key={piece.attachment.id}>
                    <button
                      type="button"
                      data-together-piece={piece.attachment.id}
                      aria-label={translateCircles(language, 'together.row.invite.a11y', { name, file: piece.attachment.originalName })}
                      onClick={() => onInvite(piece)}
                      disabled={inviting !== null}
                      aria-busy={inviting === piece.attachment.id}
                      className={`btn-press flex w-full items-center gap-2 rounded-chip px-3 text-start text-body ${FOCUS}`}
                      style={{ minHeight: 44, color: INK, outlineColor: BRAND }}
                    >
                      <span aria-hidden="true">{piece.media === 'video' ? '🎬' : '🎧'}</span>
                      <span className="min-w-0 flex-1 truncate">{piece.attachment.originalName}</span>
                      {inviting === piece.attachment.id ? <MeeshyProgressRing progress={null} label={null} diameter={16} tint={{ solid: BRAND }} /> : null}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
});

/**
 * Les vidéos et audios de la conversation directe, par la galerie que la passerelle
 * sert (`GET /conversations/:id/attachments?type=…`, membre seulement) : les plus
 * récents de chaque genre.
 */
async function loadDirectPieces(deps: ConversationsDeps, conversationId: string): Promise<readonly TogetherPiece[]> {
  if (deps.source !== 'gateway') return [];
  const listed = async (type: 'video' | 'audio'): Promise<readonly ListedAttachment[]> => {
    const result = await deps.transport.request<{ readonly attachments?: readonly unknown[] }>({
      method: 'GET',
      path: `${conversationsEndpoints.byConversationIdAttachments(conversationId)}?type=${type}&limit=${SHOWN}&together=true`,
    });
    return result.ok ? (result.data?.attachments ?? []).filter(isListed) : [];
  };
  const [videos, audios] = await Promise.all([listed('video'), listed('audio')]);
  return togetherPieces([...videos, ...audios]);
}

function useDirectPieces(deps: ConversationsDeps, conversationId: string | undefined): { readonly pieces: readonly TogetherPiece[] | null; readonly loading: boolean } {
  const pieces = useQuery(
    {
      queryKey: ['together-pieces', conversationId ?? ''],
      queryFn: () => loadDirectPieces(deps, conversationId ?? ''),
      enabled: conversationId !== undefined,
      staleTime: 60_000,
    },
    appQueryClient,
  );
  return { pieces: pieces.data ?? null, loading: pieces.isLoading };
}

export function ProfileTogetherRow({
  language,
  person,
  onNotice,
  deps = apiDeps,
  relationDeps = apiDeps,
  watch = watchRealtime,
  store = togetherStore,
}: {
  readonly language: InterfaceLanguage;
  readonly person: PersonSummary;
  readonly onNotice: (message: string, failed: boolean) => void;
  readonly deps?: ConversationsDeps;
  readonly relationDeps?: RelationDeps;
  readonly watch?: WatchRealtime;
  readonly store?: TogetherStoreApi;
}) {
  const ready = useCirclesCatalog(language);
  const links = useQuery(relationLinksQueryOptions(relationDeps), appQueryClient);
  const linked = relationLevelIfAtLeast(links.data?.find((candidate) => candidate.userId === person.id)?.effectiveLevel, 'CLOSE') !== null;
  const gate = useQuery({ ...relationRaiseGateQueryOptions(relationDeps, person.id), enabled: links.isSuccess && !linked }, appQueryClient);
  const allowed = linked || relationLevelIfAtLeast(gate.data?.accessLevel, 'CLOSE') !== null;
  const conversationId = allowed ? cachedDirectWith(appQueryClient, person.id) : undefined;
  const { pieces, loading } = useDirectPieces(deps, conversationId);
  const client = useTogetherClient({ watch, store, listen: false });
  const [inviting, setInviting] = useState<string | null>(null);
  const invitingRef = useRef<string | null>(null);

  if (!ready || !allowed) return null;
  const name = person.displayName ?? person.username;
  const invite = (piece: TogetherPiece): void => {
    if (conversationId === undefined || invitingRef.current !== null) return;
    invitingRef.current = piece.attachment.id;
    setInviting(piece.attachment.id);
    void client.invite({ toUserId: person.id, conversationId, attachmentId: piece.attachment.id }).then((outcome) => {
      invitingRef.current = null;
      setInviting(null);
      onNotice(translateCircles(language, OUTCOME_NOTICE[outcome], { name }), outcome !== 'invited');
    });
  };
  return <ProfileTogetherRowView language={language} name={name} pieces={pieces} loading={loading} onInvite={invite} inviting={inviting} />;
}
