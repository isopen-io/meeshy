import { lazy, Suspense, type CSSProperties } from 'react';

import type { StoryPlaybackStory } from '@/lib/stories/playback';
import type { CommentsSheetHost } from '@/lib/view/use-comments-sheet-host';
import { appContentFirst, type ContentFirst } from '@/lib/view/content-first';
import { DIALOG_MOTION_STYLE, SHEET_MOTION_MS, layerMotion, useLayerPresence } from '@/lib/view/dialog-exit';

/**
 * LE CHUNK À LA DEMANDE, EN UN SEUL POINT D'IMPORT (#6484) — `lazy(() =>
 * import(...))` est un APPEL STATIQUE : Rollup calcule, à CHAQUE site
 * d'appel, la liste PRÉCHARGÉE des chunks transitifs de sa cible
 * (`comment-thread` → liste, composeur, requête…) et l'inscrit dans LE CHUNK
 * QUI PORTE CET APPEL. Deux hôtes qui écrivaient chacun leur propre
 * `lazy(() => import('@/components/publication-comments-sheet')...)`
 * (`routes/story.tsx`, `routes/reels.tsx`) faisaient donc CHACUN payer cette
 * liste — mesurée à ~2 Ko gzip, la MÊME liste, deux fois : c'est elle qui a
 * fait passer le chunk `reels` au-dessus de son plafond de 7 Ko
 * (`measure-weight.mjs`) quand le lecteur des Réels a rejoint D-89.
 *
 * Un SEUL point d'import — ce module — porte l'appel une fois ; les DEUX
 * hôtes importent la référence PARESSEUSE qui en résulte, jamais l'appel
 * `lazy()` lui-même. Rollup ne place alors la liste préchargée que dans LE
 * chunk de CE module (partagé), et aucun des deux lecteurs ne la paie deux
 * fois.
 */
export function commentsSheetPreloader<T>(importer: () => Promise<T>): {
  readonly load: () => Promise<T>;
  readonly preload: (gate: ContentFirst) => void;
} {
  let pending: Promise<T> | null = null;
  const load = (): Promise<T> => {
    pending ??= importer();
    return pending;
  };
  return { load, preload: (gate) => void gate.shown.then(load).catch(() => undefined) };
}

const sheetModule = commentsSheetPreloader(() => import('@/components/publication-comments-sheet'));

/**
 * **LA FEUILLE PRÊTE AVANT LE PREMIER TOUCHER** (#25789) — demandée au toucher, elle attendait son chunk : 0,7 à 1,3 s
 * sur une story ouverte à froid, mesurées par `check-story-scene.mjs`. Le lecteur la demande quand il a montré son
 * contenu (`content-first.ts`), jamais pendant son premier média ; le montage paresseux reprend la même promesse.
 */
export const preloadCommentsSheet = (gate: ContentFirst = appContentFirst): void => sheetModule.preload(gate);

export const LazyPublicationCommentsSheet = lazy(() => sheetModule.load().then((m) => ({ default: m.PublicationCommentsSheet })));

/**
 * LE MONTAGE, LUI AUSSI PARTAGÉ (#6484) — `routes/story.tsx` et
 * `routes/reels.tsx` posaient chacun le MÊME ternaire (`host.postId !== null
 * ? <Suspense><…Sheet/></Suspense> : null`) autour de leur propre alias de
 * `LazyPublicationCommentsSheet`. Un site UNIQUE, ici, à côté de l'appel
 * `lazy()` qu'il ferme.
 */
export type CommentsSheetPresentation = 'list' | 'stage';

const SCRIM_MOTION = { '--layer-shift': '0 0', '--layer-scale': '1', background: 'var(--color-scrim)' } as CSSProperties;

export function CommentsSheetPortal({
  host,
  presentation = 'stage',
  risesWithComposer = false,
  story,
  commentCount,
}: {
  readonly host: CommentsSheetHost;
  readonly presentation?: CommentsSheetPresentation;
  readonly commentCount?: number | undefined;
  readonly risesWithComposer?: boolean;
  /** La story que le lecteur joue (#13922) — remise au fil seulement si c'est la sienne. */
  readonly story?: StoryPlaybackStory;
}) {
  const presence = useLayerPresence(host.postId, SHEET_MOTION_MS);
  const postId = presence.value;
  if (postId === null) return null;
  const leaving = presence.leaving;
  return (
    <>
      {presentation === 'list' ? (
        <div
          data-comments-sheet-scrim=""
          aria-hidden="true"
          onClick={host.close}
          className="absolute inset-0"
          {...layerMotion(leaving, { ...SCRIM_MOTION, zIndex: 3 } as CSSProperties)}
        />
      ) : null}
      <div
        data-comments-sheet-motion=""
        {...(leaving ? { 'data-leaving': '', inert: true } : {})}
        className="pointer-events-none absolute inset-0"
        style={{ ...DIALOG_MOTION_STYLE, zIndex: 3 }}
      >
        <Suspense fallback={null}>
          <LazyPublicationCommentsSheet
            postId={postId}
            onClose={host.close}
            onWritingBar={host.reportWriting}
            risesWithComposer={risesWithComposer}
            presentation={presentation}
            {...(story !== undefined && story.id === postId ? { story } : {})}
            {...(commentCount === undefined ? {} : { commentCount })}
          />
        </Suspense>
      </div>
    </>
  );
}
