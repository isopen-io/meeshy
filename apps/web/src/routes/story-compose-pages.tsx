import { memo, useCallback, useRef, useState } from 'react';

import { backgroundCss } from '@/lib/canvas/background';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { STORY_PLAIN_BACKGROUND } from '@/lib/stories/story-document';
import { isStudioPagePublishable, type StudioPage } from '@/lib/stories/studio-page';
import { firstFrameSrc } from '@/lib/media/local-media';
import { useFlip } from '@/lib/use-flip';
import { ExitPresence, useExitMotion } from '@/lib/view/exit-presence';
import { INFORM_FADE, layerMotion, useLayerPresence } from '@/lib/view/layer-presence';
import { REORDER_FLIP_DURATION_MS, REORDER_FLIP_EASING } from '@/lib/view/list-reorder-flip';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { MeeshyDeleteDot } from '@/components/kit/meeshy-delete-dot';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { useArrivalRebound } from '@/routes/studio-rebound';

/**
 * **LE RAIL DES SCÈNES — LA RANGÉE HAUTE** (#7684, §1.2) — miroir de
 * `ComposerSlideRail.swift:39-79` : une tuile 9:16 de 44 px de haut par PAGE,
 * la COURANTE cerclée de la couleur de marque, une corbeille sur la tuile
 * courante SEULEMENT et jamais sous deux pages
 * (`ComposerHeaderTiles.showsDelete`, :171-173).
 *
 * **LES CIBLES** (règle web ≥ 44 px, revue-correction #7684) : le VISUEL de la
 * tuile garde la forme d'une scène (24,75 × 44), sa CIBLE fait 44 × 44. La
 * corbeille a sa PROPRE cible de 44 × 44, posée À CÔTÉ de la tuile courante —
 * jamais par-dessus : une corbeille qui recouvrait la tuile faisait qu'un tap
 * sur la scène courante la SUPPRIMAIT. Seule sa pastille (14 px) mord le coin
 * du visuel, comme la croix d'iOS (`offset(x: 4, y: -4)`).
 *
 * **La tuile montre la vignette du FOND**, jamais un moteur de scène monté ;
 * elle est MÉMOÏSÉE sur des primitives : taper dans le texte d'une page ne
 * re-rend aucune tuile (Zero Unnecessary Re-render). Une page dont un média a
 * ÉCHOUÉ le dit sur SA tuile (`data-page-phase="failed"`) — sans quoi Publier
 * resterait inerte pour une raison que l'écran courant ne montre pas.
 */
const TARGET = 44;
const TILE_HEIGHT = 44;
const TILE_VISUAL_WIDTH = TILE_HEIGHT * (9 / 16);
const RAIL_GAP = 8;

const pageSelector = (id: string): string => `[data-story-studio-page="${CSS.escape(id)}"]`;
const BADGE_BITE = 10;
const DELETE_KEY = ':delete';
const tileMayExit = (key: string): boolean => !key.endsWith(DELETE_KEY);
const TILE_RING = 20;

/** LA MONTÉE D'UNE PAGE (#26812) — la part moyenne de ses médias en vol, `null` quand rien ne monte. */
function climbOf(page: StudioPage): number | null {
  const parts = [page.background, page.overlay, page.sound].flatMap((asset) => (asset?.upload.phase === 'uploading' ? [asset.upload.progress] : []));
  return parts.length === 0 ? null : parts.reduce((sum, part) => sum + part, 0) / parts.length;
}

export function StudioPageRail({
  lang,
  pages: served,
  currentPageId,
  onSelect,
  onDelete,
  locked = false,
}: {
  readonly lang: InterfaceLanguage;
  readonly pages: readonly StudioPage[];
  readonly currentPageId: string;
  readonly onSelect: (id: string) => void;
  /** Absente en retouche (#9126) : une scène y EST une pièce du message, elle
   * ne se jette pas depuis le studio. */
  readonly onDelete?: (id: string) => void;
  /**
   * **VERROUILLÉ PENDANT L'ENVOI** (#7707, revue-correction) — le plan publié
   * a déjà groupé les pages par `studioPublishPlan`, AVANT la première
   * requête de la séquence : une page retirée du rail après ce point est
   * publiée quand même, puisque le groupe qui la porte est déjà figé. La
   * corbeille disparaît (jamais grisée, loi 4 : elle n'aurait plus aucun
   * effet honnête) et les tuiles deviennent `inert` — le rail reste visible
   * (l'auteur voit encore quelles pages restent à partir) mais ne répond
   * plus au geste, comme le reste de la composition (`story-compose.tsx`).
   */
  readonly locked?: boolean;
}) {
  /* Le rail fond quand il n'a plus qu'une scène à montrer (#18335). */
  const rail = useLayerPresence(served.length > 1 ? served : null);
  const pages = rail.value ?? served;
  const order = pages.map((page) => page.id).join('\n');
  const railRef = useRef<HTMLDivElement | null>(null);
  const [asking, setAsking] = useState<{ readonly id: string; readonly index: number } | null>(null);
  useArrivalRebound(
    railRef,
    'pages',
    pages.map((page) => page.id),
    pageSelector,
  );
  const ask = useCallback((id: string, index: number) => setAsking({ id, index }), []);
  const settle = () => {
    setAsking(null);
    requestAnimationFrame(() => railRef.current?.querySelector<HTMLElement>('[data-story-studio-page][aria-current="true"]')?.focus());
  };
  if (rail.value === null) return <span aria-hidden="true" className="min-w-0 flex-1" />;
  return (
    <div
      ref={railRef}
      role="group"
      aria-label={locked ? undefined : translate(lang, 'story.studio.pages.label')}
      data-story-studio-page-rail
      className="scrollbar-none relative flex min-w-0 flex-1 items-start overflow-x-auto"
      {...layerMotion(rail.leaving, { ...INFORM_FADE, gap: RAIL_GAP })}
      inert={locked || rail.leaving}
    >
      <ExitPresence scope="studio-pages" mayExit={tileMayExit}>
        {pages.flatMap((page, index) => {
          const current = page.id === currentPageId;
          const tile = (
            <StudioPageTile
              key={page.id}
              lang={lang}
              id={page.id}
              index={index}
              count={pages.length}
              current={current}
              failed={!isStudioPagePublishable(page)}
              /* La page courante dit sa montée sur sa ligne ; une retouche (sans corbeille) ne monte rien. */
              climb={current || onDelete === undefined ? null : climbOf(page)}
              previewUrl={page.background?.previewUrl ?? null}
              mediaType={page.background?.mediaType ?? null}
              order={order}
              onSelect={onSelect}
            />
          );
          return current && !locked && onDelete !== undefined
            ? [tile, <StudioPageDelete key={`${page.id}${DELETE_KEY}`} lang={lang} id={page.id} index={index} onAsk={ask} />]
            : [tile];
        })}
      </ExitPresence>
      {asking === null || onDelete === undefined ? null : (
        <ConfirmDialog
          name="studio-page-delete"
          title={translate(lang, 'story.studio.page.remove', { index: String(asking.index + 1) })}
          cancelLabel={translate(lang, 'common.cancel')}
          confirmLabel={translate(lang, 'rowActions.delete')}
          tone="destructive"
          onConfirm={() => {
            onDelete(asking.id);
            settle();
          }}
          onCancel={settle}
        />
      )}
    </div>
  );
}

const StudioPageTile = memo(function StudioPageTile({
  lang,
  id,
  index,
  count,
  current,
  failed,
  climb,
  previewUrl,
  mediaType,
  order,
  onSelect,
}: {
  readonly lang: InterfaceLanguage;
  readonly id: string;
  readonly index: number;
  readonly count: number;
  readonly current: boolean;
  readonly failed: boolean;
  /** `null` : rien ne monte ; 0 : aucun octet n'est encore parti. */
  readonly climb: number | null;
  readonly previewUrl: string | null;
  readonly mediaType: 'image' | 'video' | null;
  /** L'ordre du rail : la vignette glisse vers sa nouvelle place quand il change. */
  readonly order: string;
  readonly onSelect: (id: string) => void;
}) {
  const position = translate(lang, 'story.studio.page.position', { index: String(index + 1), count: String(count) });
  const ref = useRef<HTMLButtonElement | null>(null);
  const leaving = useExitMotion(ref, 'lift');
  useFlip(ref, { key: leaving ? null : order, duration: REORDER_FLIP_DURATION_MS, easing: REORDER_FLIP_EASING });
  return (
    <button
      ref={ref}
      type="button"
      data-story-studio-page={id}
      data-story-studio-page-tile
      {...(failed ? { 'data-page-phase': 'failed' } : {})}
      aria-current={current ? 'true' : undefined}
      aria-busy={climb === null ? undefined : true}
      aria-label={failed ? `${position} — ${translate(lang, 'story.studio.page.failed')}` : position}
      onClick={() => onSelect(id)}
      className="relative grid shrink-0 place-items-center rounded focus-visible:outline-2"
      style={{ width: TARGET, height: TILE_HEIGHT, outlineColor: 'var(--color-ios-brand)' }}
    >
      <span
        aria-hidden="true"
        className="block overflow-hidden"
        style={{
          width: TILE_VISUAL_WIDTH,
          height: TILE_HEIGHT,
          borderRadius: 4,
          border: current ? '1.5px solid var(--color-ios-brand)' : '0.5px solid var(--color-edge)',
          backgroundColor: backgroundCss(STORY_PLAIN_BACKGROUND, 'var(--color-ios-card)'),
        }}
      >
        {previewUrl === null ? null : mediaType === 'video' ? (
          // eslint-disable-next-line jsx-a11y/media-has-caption -- vignette muette et décorative, pas un lecteur.
          <video src={firstFrameSrc(previewUrl)} muted playsInline preload="metadata" className="h-full w-full object-cover" />
        ) : (
          <img src={previewUrl} alt="" decoding="async" className="h-full w-full object-cover" />
        )}
      </span>
      {climb === null ? null : (
        <span className="absolute inset-0 grid place-items-center">
          <MeeshyProgressRing progress={climb > 0 ? climb : null} label={null} diameter={TILE_RING} tone="deep" scrim />
        </span>
      )}
      {failed ? (
        <span
          aria-hidden="true"
          className="absolute rounded-full"
          style={{ width: 8, height: 8, bottom: 3, insetInlineStart: '50%', marginInlineStart: -4, backgroundColor: 'var(--color-error)' }}
        />
      ) : null}
    </button>
  );
});

const StudioPageDelete = memo(function StudioPageDelete({
  lang,
  id,
  index,
  onAsk,
}: {
  readonly lang: InterfaceLanguage;
  readonly id: string;
  readonly index: number;
  readonly onAsk: (id: string, index: number) => void;
}) {
  return (
    <MeeshyDeleteDot
      data-story-studio-page-delete
      label={translate(lang, 'story.studio.page.remove', { index: String(index + 1) })}
      onPress={() => onAsk(id, index)}
      dotTop={0}
      dotInsetInlineStart={-((TARGET - TILE_VISUAL_WIDTH) / 2 + BADGE_BITE)}
      style={{ marginInlineStart: -RAIL_GAP }}
    />
  );
});
