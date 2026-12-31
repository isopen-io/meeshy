import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { InfoAlone } from '@/components/info-hint';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';

import { CHROME_ACTION_HIT_CLASS, ChromeActionDisc } from '@/components/chrome-action';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { FEED_GLYPHS } from '@/components/glyphs-feed';
import { STORIES_MINE_GLYPHS } from '@/components/glyphs-stories-mine';
import { MeeshyAudioPlayRing, meeshyAudioPlayRingPhaseOf } from '@/components/kit/meeshy-audio-play-ring';
import { MeeshySkeleton } from '@/components/kit/meeshy-skeleton';
import { MeeshyStateBlock } from '@/components/kit/meeshy-state-block';
import { LensPaginationFooter } from '@/components/lens-pagination-footer';
import { LiveAnnouncement } from '@/components/live-announcement';
import { GLYPH_SIZE } from '@/components/ui-chrome';
import { apiDeps } from '@/lib/api/deps';
import { attachmentSrc } from '@/lib/api/media-url';
import type { HttpTransport } from '@/lib/api/http';
import {
  MY_SOUNDS_PAGE_SIZE,
  SOUND_TITLE_MAX_LENGTH,
  flattenMySounds,
  mySoundsQueryOptions,
  performRemoveSound,
  performRenameSound,
  type MySound,
  type MySoundsDeps,
} from '@/lib/api/my-sounds';
import { translate } from '@/lib/i18n-catalog';
import { isSoundsMineCatalogLoaded, loadSoundsMineCatalog, translateSoundsMine } from '@/lib/i18n-sounds-mine-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { loadMoreRootMargin, paginationStateOf, showsAllLoadedHint } from '@/lib/lens/pagination';
import { useOnline } from '@/lib/net/online';
import { ExitPresence, useExitMotion } from '@/lib/view/exit-presence';
import { coordinateNativeMedia } from '@/lib/view/native-media-coordination';
import { useLiveAnnouncer } from '@/lib/view/use-live-announcer';
import { useLoadMoreSentinel } from '@/lib/view/use-load-more-sentinel';
import { Link } from '@/routes/route-table';

/**
 * **« MES SONS »** (#9848) — `/me/sounds`, atteint depuis Réglages › Outils :
 * les sons dont le lecteur est l'auteur — téléversés, ou extraits de ses
 * vidéos —, et le geste qui en retire un de SA bibliothèque. Miroir de l'onglet
 * « Mes sons » du sélecteur iOS (`SoundLibraryPicker`), dont le web n'a pas
 * d'équivalent : sans cet écran, un son ne se retirait d'aucune façon.
 *
 * **RETIRER N'EST PAS EFFACER**, et la confirmation le dit AVANT le geste : le
 * son quitte la bibliothèque et ne s'ajoute plus à une nouvelle publication,
 * mais les publications déjà parues continuent de le jouer. Leur nombre
 * (`postCount`, le même ensemble que la page du son) est dans la ligne
 * qu'on a déjà : aucune requête de plus pour l'annoncer.
 *
 * **OPTIMISTE, AVEC RETOUR À SA PLACE** (`performRemoveSound`) : la rangée et
 * la modale partent dans le même rendu ; un refus remet la rangée juste après
 * son plus proche voisin encore présent, et l'annonce le dit.
 *
 * **HORS LIGNE, « RETIRER » ET « RENOMMER » S'ÉTEIGNENT ET L'ÉCRAN LE DIT AVANT
 * LE GESTE** — même règle que « Mes stories » (D-83) : un geste qu'aucun
 * réseau ne confirmerait ne se joue pas en optimiste.
 *
 * **LA RANGÉE SE MANIE COMME SUR iOS** (#25762) : la vignette joue le son
 * (`useSoundPreview`, un seul à la fois), le crayon renomme le titre sur place
 * (`performRenameSound`, optimiste), et la ligne dit publications ET lectures.
 *
 * **SES LIBELLÉS VOYAGENT AVEC LUI** (`i18n-sounds-mine-catalog.ts`) : le
 * catalogue d'interface et la première peinture sont à leur plafond, donc
 * l'écran attend son catalogue avant son premier rendu (`SoundsMineScreen`),
 * sans rien ajouter à la table des routes.
 */

const HEADER_HEIGHT = 64;
const SOUND_ROW_HEIGHT_ESTIMATE = 72;
const COVER_DIAMETER = 48;

export function soundRowTitle(sound: MySound, language: InterfaceLanguage): string {
  return sound.title.trim() === '' ? translateSoundsMine(language, 'soundsMine.untitled') : sound.title;
}

export function soundPostCountLabel(count: number, language: InterfaceLanguage): string {
  return translateSoundsMine(language, count === 1 ? 'soundsMine.posts.one' : 'soundsMine.posts.other', { count: String(count) });
}

export function soundRemovalBody(postCount: number, language: InterfaceLanguage): string {
  if (postCount <= 0) return translateSoundsMine(language, 'soundsMine.remove.body.unused');
  return translateSoundsMine(language, postCount === 1 ? 'soundsMine.remove.body.one' : 'soundsMine.remove.body.other', {
    count: String(postCount),
  });
}

function SoundsMineHeader({
  language,
  titleRef,
}: {
  readonly language: InterfaceLanguage;
  readonly titleRef: RefObject<HTMLHeadingElement | null>;
}) {
  return (
    <header className="flex shrink-0 items-center gap-2 px-3" style={{ height: HEADER_HEIGHT }}>
      <Link
        to="settings"
        aria-label={translateSoundsMine(language, 'soundsMine.back')}
        className={`${CHROME_ACTION_HIT_CLASS} focus-visible:outline-2 focus-visible:outline-offset-2`}
        style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <ChromeActionDisc>
          <Glyph name="caretLeft" size={16} className="rtl:-scale-x-100" />
        </ChromeActionDisc>
      </Link>
      <h1
        ref={titleRef}
        tabIndex={-1}
        className="min-w-0 flex-1 truncate text-screen font-bold focus:outline-none"
        style={{ color: 'var(--color-ios-ink)' }}
      >
        {translateSoundsMine(language, 'soundsMine.title')}
      </h1>
    </header>
  );
}

/** Ce que la vignette joue : rien, la préparation du fichier, ou la lecture et sa fraction. */
export type SoundPreview = { readonly id: string; readonly phase: 'buffering' | 'playing'; readonly progress: number } | null;

const PREVIEW_PROGRESS_STEP = 1 / 50;

/**
 * **UN SEUL SON JOUE, ET IL SE TAIT EN QUITTANT L'ÉCRAN** (#25762) — miroir de
 * `SoundLibraryPickerModel.togglePreview` / `stopPreview` (iOS) : UN `<audio>`
 * pour tout l'écran, entré au coordinateur des médias (un autre média qui
 * démarre l'arrête, et il arrête l'autre). Toucher la vignette du son qui joue
 * l'arrête ; toucher une autre vignette change de son. Le démontage coupe.
 */
export function useSoundPreview(onFailure: () => void) {
  const element = useRef<HTMLAudioElement | null>(null);
  const [preview, setPreview] = useState<SoundPreview>(null);
  const current = useRef<string | null>(null);
  const failure = useRef(onFailure);
  failure.current = onFailure;

  const clear = useCallback(() => {
    current.current = null;
    setPreview(null);
  }, []);

  const bind = useCallback(
    (next: HTMLAudioElement | null) => {
      const previous = element.current;
      element.current = next;
      if (next === null) {
        current.current = null;
        if (previous !== null && !previous.paused) previous.pause();
        return;
      }
      coordinateNativeMedia(next);
      next.addEventListener('playing', () => {
        const id = current.current;
        if (id !== null) setPreview((was) => ({ id, phase: 'playing', progress: was?.id === id ? was.progress : 0 }));
      });
      next.addEventListener('waiting', () => {
        const id = current.current;
        if (id !== null) setPreview((was) => ({ id, phase: 'buffering', progress: was?.id === id ? was.progress : 0 }));
      });
      next.addEventListener('timeupdate', () => {
        const id = current.current;
        const fraction = next.duration > 0 && Number.isFinite(next.duration) ? Math.min(1, next.currentTime / next.duration) : 0;
        if (id === null) return;
        setPreview((was) =>
          was === null || was.id !== id || Math.abs(was.progress - fraction) < PREVIEW_PROGRESS_STEP ? was : { ...was, progress: fraction },
        );
      });
      next.addEventListener('pause', () => {
        if (next.paused) clear();
      });
      next.addEventListener('ended', clear);
      next.addEventListener('error', () => {
        if (current.current === null) return;
        clear();
        failure.current();
      });
    },
    [clear],
  );

  const stop = useCallback(() => {
    const audio = element.current;
    clear();
    if (audio !== null && !audio.paused) audio.pause();
  }, [clear]);

  const toggle = useCallback(
    (sound: MySound) => {
      const audio = element.current;
      if (audio === null || sound.fileUrl === null) return;
      if (current.current === sound.id) {
        stop();
        return;
      }
      current.current = sound.id;
      setPreview({ id: sound.id, phase: 'buffering', progress: 0 });
      audio.src = attachmentSrc(sound.fileUrl);
      void Promise.resolve(audio.play()).catch(() => {
        if (current.current !== sound.id) return;
        clear();
        failure.current();
      });
    },
    [clear, stop],
  );

  return { preview, toggle, bind, element };
}

function SoundCoverArt({ sound, playable = false }: { readonly sound: MySound; readonly playable?: boolean }) {
  if (sound.coverUrl !== null) {
    return <img src={sound.coverUrl} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-12 rounded-full object-cover" />;
  }
  return (
    <span
      aria-hidden="true"
      className="absolute inset-0 grid size-12 place-items-center rounded-full text-ios-on-brand"
      style={{ background: sound.coverColor ?? 'var(--color-ios-brand)' }}
    >
      {playable ? null : <GlyphSvg glyph={FEED_GLYPHS.musicNote} size={GLYPH_SIZE.lg} />}
    </span>
  );
}

/**
 * LA VIGNETTE EST LE BOUTON ÉCOUTER / ARRÊTER (iOS `SoundLibraryPicker.swift`
 * `cover`) : la vignette, un voile, et le contrôle de lecture du kit, le même que
 * partout (#25404) ; il balaie tant que le fichier se prépare. Un son sans
 * fichier reste une image.
 */
function SoundThumb({
  sound,
  preview,
  media,
  language,
  onToggle,
}: {
  readonly sound: MySound;
  readonly preview: SoundPreview;
  readonly media: RefObject<HTMLAudioElement | null>;
  readonly language: InterfaceLanguage;
  readonly onToggle: (sound: MySound) => void;
}) {
  if (sound.fileUrl === null) {
    return (
      <span className="relative size-12 shrink-0">
        <SoundCoverArt sound={sound} />
      </span>
    );
  }
  const mine = preview !== null && preview.id === sound.id ? preview : null;
  const label = translateSoundsMine(
    language,
    mine === null ? 'soundsMine.preview.play' : mine.phase === 'buffering' ? 'soundsMine.preview.preparing' : 'soundsMine.preview.stop',
  );
  return (
    <span className="relative size-12 shrink-0" style={{ color: 'var(--ios-on-media)' }}>
      <SoundCoverArt sound={sound} playable />
      <span aria-hidden="true" className="absolute inset-0 rounded-full" style={{ background: 'var(--ios-scrim)' }} />
      <span className="absolute inset-0 grid place-items-center">
        <MeeshyAudioPlayRing
          media={mine === null ? null : media.current}
          isPlaying={mine !== null}
          progress={mine?.progress ?? 0}
          phase={meeshyAudioPlayRingPhaseOf({ failed: false, waiting: mine?.phase === 'buffering', isPlaying: mine !== null })}
          size="compact"
          surface="ink"
          tint="var(--ios-on-media)"
          toggleLabel={label}
          progressLabel={translate(language, 'media.audio.position')}
          onToggle={() => onToggle(sound)}
          toggleData={{ 'data-my-sound-preview': mine === null ? 'idle' : mine.phase }}
        />
      </span>
    </span>
  );
}

/**
 * LE TITRE SE RENOMME SUR PLACE (iOS : le crayon, `:379-387`, et l'alerte
 * pré-remplie `:157-185`) : le crayon change le titre en champ, pré-rempli,
 * sélectionné. Entrée ou sortie du champ enregistre, Échap renonce. Le titre
 * est PUBLIC, et le champ le dit pendant qu'on écrit ; vide, la ligne se relit
 * « Son original ».
 */
function SoundTitleEditor({
  sound,
  language,
  onCommit,
  onCancel,
}: {
  readonly sound: MySound;
  readonly language: InterfaceLanguage;
  readonly onCommit: (title: string) => void;
  readonly onCancel: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const settled = useRef(false);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const finish = (commit: boolean): void => {
    if (settled.current) return;
    settled.current = true;
    if (commit) onCommit(input.current?.value ?? sound.title);
    else onCancel();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      finish(true);
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    }
  };
  return (
    <span className="grid gap-0.5">
      <input
        ref={input}
        type="text"
        defaultValue={sound.title}
        placeholder={translateSoundsMine(language, 'soundsMine.untitled')}
        maxLength={SOUND_TITLE_MAX_LENGTH}
        enterKeyHint="done"
        aria-label={translateSoundsMine(language, 'soundsMine.rename.field')}
        data-my-sound-title-input
        onKeyDown={onKeyDown}
        onBlur={() => finish(true)}
        className="min-h-11 w-full rounded-chip px-2 text-body font-semibold outline-none focus-visible:outline-2"
        style={{ backgroundColor: 'var(--color-ios-surface)', color: 'var(--color-ios-ink)', outlineColor: 'var(--color-ios-brand)' }}
      />
      <span className="truncate px-2 text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
        {translateSoundsMine(language, 'soundsMine.rename.public')}
      </span>
    </span>
  );
}

const compactCount = (value: number): string => {
  try {
    return new Intl.NumberFormat(document.documentElement.lang || undefined, { notation: 'compact' }).format(value);
  } catch {
    return String(value);
  }
};

/** Publications et lectures, en glyphe + nombre comme iOS ; la phrase entière part à la voix. */
export function soundStatsLabel(sound: Pick<MySound, 'postCount' | 'playCount'>, language: InterfaceLanguage): string {
  const parts = [
    sound.postCount > 0 ? soundPostCountLabel(sound.postCount, language) : null,
    sound.playCount > 0
      ? translateSoundsMine(language, sound.playCount === 1 ? 'soundsMine.plays.one' : 'soundsMine.plays.other', { count: String(sound.playCount) })
      : null,
  ];
  return parts.filter((part): part is string => part !== null).join(', ');
}

function SoundStats({ sound, language }: { readonly sound: MySound; readonly language: InterfaceLanguage }) {
  if (sound.postCount <= 0 && sound.playCount <= 0) return null;
  return (
    <p
      role="img"
      aria-label={soundStatsLabel(sound, language)}
      data-my-sound-stats
      className="flex items-center gap-2 truncate text-caption"
      style={{ color: 'var(--color-ios-ink-2)' }}
    >
      {sound.postCount > 0 ? (
        <span className="inline-flex items-center gap-1" aria-hidden="true">
          <GlyphSvg glyph={SETTINGS_GLYPHS.chats} size={GLYPH_SIZE.xs} />
          {compactCount(sound.postCount)}
        </span>
      ) : null}
      {sound.playCount > 0 ? (
        <span className="inline-flex items-center gap-1" aria-hidden="true">
          <Glyph name="fillPlay" size={GLYPH_SIZE.xs} />
          {compactCount(sound.playCount)}
        </span>
      ) : null}
    </p>
  );
}

export function MySoundRow({
  sound,
  language,
  preview,
  media,
  editing,
  onTogglePreview,
  onStartRename,
  onCommitRename,
  onCancelRename,
  onRequestRemove,
  removeDisabled,
}: {
  readonly sound: MySound;
  readonly language: InterfaceLanguage;
  readonly preview: SoundPreview;
  readonly media: RefObject<HTMLAudioElement | null>;
  readonly editing: boolean;
  readonly onTogglePreview: (sound: MySound) => void;
  readonly onStartRename: (sound: MySound) => void;
  readonly onCommitRename: (sound: MySound, title: string) => void;
  readonly onCancelRename: () => void;
  readonly onRequestRemove: (sound: MySound) => void;
  readonly removeDisabled: boolean;
}) {
  const row = useRef<HTMLLIElement>(null);
  useExitMotion(row);
  const pencil = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(editing);
  useEffect(() => {
    if (wasEditing.current && !editing) pencil.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  return (
    <li ref={row} data-my-sound={sound.id} className="flex items-center gap-3 rounded-card px-3 py-2" style={{ backgroundColor: 'var(--color-ios-card)' }}>
      <SoundThumb sound={sound} preview={preview} media={media} language={language} onToggle={onTogglePreview} />
      <div className="min-w-0 flex-1">
        {editing ? (
          <SoundTitleEditor sound={sound} language={language} onCommit={(title) => onCommitRename(sound, title)} onCancel={onCancelRename} />
        ) : (
          <>
            <p data-my-sound-title className="truncate text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
              {soundRowTitle(sound, language)}
            </p>
            <SoundStats sound={sound} language={language} />
          </>
        )}
      </div>
      {editing ? null : (
        <button
          ref={pencil}
          type="button"
          onClick={() => onStartRename(sound)}
          disabled={removeDisabled}
          aria-label={translateSoundsMine(language, 'soundsMine.action.rename')}
          data-my-sound-rename
          className="btn-press grid shrink-0 place-items-center rounded-chip focus-visible:outline-2 disabled:opacity-40"
          style={{ minWidth: 44, minHeight: 44, color: 'var(--color-ios-ink-2)', outlineColor: 'var(--color-ios-brand)' }}
        >
          <GlyphSvg glyph={STORIES_MINE_GLYPHS.pencilSimple} size={GLYPH_SIZE.md} />
        </button>
      )}
      <button
        type="button"
        onClick={() => onRequestRemove(sound)}
        disabled={removeDisabled}
        aria-label={translateSoundsMine(language, 'soundsMine.action.remove')}
        data-my-sound-remove
        className="btn-press grid shrink-0 place-items-center rounded-chip focus-visible:outline-2 disabled:opacity-40"
        style={{ minWidth: 44, minHeight: 44, color: 'var(--color-error)', outlineColor: 'var(--color-error)' }}
      >
        <GlyphSvg glyph={STORIES_MINE_GLYPHS.trash} size={GLYPH_SIZE.lg} />
      </button>
    </li>
  );
}

const SKELETON_ROWS = 4;

/** Le chargement à froid : la forme des rangées, jamais un écran blanc ; la liste dit « occupée » une fois. */
export function SoundsMineSkeleton() {
  return (
    <>
      {Array.from({ length: SKELETON_ROWS }, (_, index) => (
        <li key={index} aria-hidden="true" data-my-sounds-skeleton className="flex items-center gap-3 rounded-card px-3 py-2" style={{ backgroundColor: 'var(--color-ios-card)' }}>
          <MeeshySkeleton shape={{ kind: 'circle', diameter: COVER_DIAMETER }} />
          <span className="grid min-w-0 flex-1 gap-2">
            <MeeshySkeleton shape={{ kind: 'line', widthRatio: 0.6, height: 14 }} />
            <MeeshySkeleton shape={{ kind: 'line', widthRatio: 0.3, height: 10 }} />
          </span>
        </li>
      ))}
    </>
  );
}

export function SoundsMineEmpty({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <li className="grid flex-1 content-center justify-items-center gap-3 px-6 py-12 text-center" data-my-sounds-empty>
      <span aria-hidden="true" style={{ color: 'var(--color-ios-brand)', opacity: 0.4 }}>
        <GlyphSvg glyph={FEED_GLYPHS.musicNote} size={44} />
      </span>
      <MeeshyStateBlock kind="empty" size="compact" title={translateSoundsMine(language, 'soundsMine.empty.title')} />
      <InfoAlone
        hint={{ label: translateSoundsMine(language, 'soundsMine.empty.question'), text: translateSoundsMine(language, 'soundsMine.empty.subtitle'), glyph: SETTINGS_GLYPHS.info }}
      />
    </li>
  );
}

function SoundsMineError({ language, online, onRetry }: { readonly language: InterfaceLanguage; readonly online: boolean; readonly onRetry: () => void }) {
  return (
    <li className="grid flex-1 content-center px-6" data-my-sounds-error>
      <MeeshyStateBlock
        kind={online ? 'error' : 'offline'}
        title={online ? translateSoundsMine(language, 'soundsMine.error.title') : translate(language, 'feed.offline.title')}
        primary={{ title: translate(language, 'feed.retry'), perform: onRetry, data: { 'data-my-sounds-retry': '' } }}
      />
    </li>
  );
}

/**
 * `transport` est injectable pour que le témoin fasse répondre la passerelle
 * comme il l'entend (refus, attente). Par défaut : le transport de l'app.
 */
export function SoundsMineView({ transport }: { readonly transport?: HttpTransport }) {
  const language = currentInterfaceLanguage();
  const queryClient = useQueryClient();
  const online = useOnline();
  const deps = useMemo<MySoundsDeps>(
    () => (transport === undefined ? apiDeps : { source: 'gateway', transport }),
    [transport],
  );
  const corpus = useInfiniteQuery(mySoundsQueryOptions(deps));
  const sounds = flattenMySounds(corpus.data);
  const { text: announcement, tone, announce } = useLiveAnnouncer();
  const [pending, setPending] = useState<MySound | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [focusTitleTick, setFocusTitleTick] = useState(0);
  const frame = useRef<HTMLUListElement>(null);

  /* Le bouton qui a ouvert la confirmation part avec sa rangée : le focus
     rejoint le titre APRÈS le rendu qui retire la modale (même motif que
     « Mes stories »). */
  useEffect(() => {
    if (focusTitleTick > 0) titleRef.current?.focus();
  }, [focusTitleTick]);

  const { preview, toggle: togglePreview, bind: bindPreview, element: previewMedia } = useSoundPreview(
    useCallback(() => announce(translateSoundsMine(language, 'soundsMine.preview.failure'), 'error'), [announce, language]),
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const startRename = useCallback((sound: MySound) => setEditingId(sound.id), []);
  const cancelRename = useCallback(() => setEditingId(null), []);
  const commitRename = useCallback(
    (sound: MySound, title: string) => {
      setEditingId(null);
      void performRenameSound({ sound, title, deps: { ...deps, queryClient, isOnline: () => online } }).then((outcome) => {
        if (outcome === 'failed' || outcome === 'offline') announce(translateSoundsMine(language, 'soundsMine.rename.failure'), 'error');
      });
    },
    [deps, queryClient, online, announce, language],
  );

  const requestRemove = useCallback((sound: MySound) => setPending(sound), []);
  const cancelRemove = useCallback(() => setPending(null), []);
  const confirmRemove = useCallback(() => {
    const sound = pending;
    setPending(null);
    if (sound === null || !online) return;
    setFocusTitleTick((tick) => tick + 1);
    void performRemoveSound({ sound, deps: { ...deps, queryClient, isOnline: () => online } }).then((outcome) => {
      announce(
        translateSoundsMine(language, outcome === 'done' ? 'soundsMine.remove.success' : 'soundsMine.remove.failure'),
        outcome === 'done' ? 'neutral' : 'error',
      );
    });
  }, [pending, online, deps, queryClient, announce, language]);

  const unreachable = corpus.data === undefined && (corpus.isError || !online);
  const loading = corpus.data === undefined && !unreachable;
  const paginationState = paginationStateOf(corpus);
  const { observe: observeTail } = useLoadMoreSentinel({
    root: frame,
    rootMargin: loadMoreRootMargin(SOUND_ROW_HEIGHT_ESTIMATE),
    enabled: paginationState === 'idle' && sounds.length > 0,
    onReach: () => void corpus.fetchNextPage(),
  });

  return (
    <main className="relative flex h-dvh flex-col overflow-hidden pt-safe">
      <SoundsMineHeader language={language} titleRef={titleRef} />

      {online ? null : (
        <p role="status" data-my-sounds-offline className="px-4 pb-2 text-check" style={{ color: 'var(--color-ios-ink-2)' }}>
          {translateSoundsMine(language, 'soundsMine.offline')}
        </p>
      )}

      <ul
        ref={frame}
        data-my-sounds-list
        className="scrollbar-none overscroll-contain flex flex-1 flex-col gap-2 overflow-y-auto px-3 pb-safe"
        {...(loading ? { 'aria-busy': true } : {})}
      >
        {unreachable ? (
          <SoundsMineError language={language} online={online} onRetry={() => void corpus.refetch()} />
        ) : loading ? (
          <SoundsMineSkeleton />
        ) : sounds.length === 0 ? (
          <SoundsMineEmpty language={language} />
        ) : (
          <>
            <ExitPresence scope="my-sounds">
              {sounds.map((sound) => (
                <MySoundRow
                  key={sound.id}
                  sound={sound}
                  language={language}
                  preview={preview !== null && preview.id === sound.id ? preview : null}
                  media={previewMedia}
                  editing={editingId === sound.id}
                  onTogglePreview={togglePreview}
                  onStartRename={startRename}
                  onCommitRename={commitRename}
                  onCancelRename={cancelRename}
                  onRequestRemove={requestRemove}
                  removeDisabled={!online}
                />
              ))}
            </ExitPresence>
            <LensPaginationFooter
              state={paginationState}
              showsAllLoadedHint={showsAllLoadedHint(sounds.length, MY_SOUNDS_PAGE_SIZE)}
              onRetry={() => void corpus.fetchNextPage()}
              sentinelRef={observeTail}
            />
          </>
        )}
      </ul>

      {pending === null ? null : (
        <ConfirmDialog
          name="my-sound-remove"
          title={translateSoundsMine(language, 'soundsMine.remove.title')}
          body={soundRemovalBody(pending.postCount, language)}
          cancelLabel={translate(language, 'common.cancel')}
          confirmLabel={translateSoundsMine(language, 'soundsMine.remove.confirm')}
          tone="destructive"
          onConfirm={confirmRemove}
          onCancel={cancelRemove}
        />
      )}

      <audio ref={bindPreview} preload="none" className="hidden" data-my-sounds-audio />

      <LiveAnnouncement text={announcement} tone={tone} marker="mySounds" />
    </main>
  );
}

export default function SoundsMineScreen() {
  const language = currentInterfaceLanguage();
  const [ready, setReady] = useState(() => isSoundsMineCatalogLoaded(language));
  useEffect(() => {
    if (ready) return undefined;
    let live = true;
    loadSoundsMineCatalog(language).then(
      () => {
        if (live) setReady(true);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [language, ready]);
  return ready ? <SoundsMineView /> : null;
}
