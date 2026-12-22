import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useStore } from 'zustand/react';
import { trackingLinksOf } from '@meeshy/shared/utils/text-segments';

import type { SceneScrubPainter } from '@/components/scene-scrub-bar';
import { PublicationLanguageBarLazy } from '@/components/publication-language-bar-lazy';
import { PlaybackStallIndicator } from '@/components/playback-stall-indicator';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { CommentsSheetPortal, preloadCommentsSheet } from '@/components/publication-comments-sheet-lazy';
import { PublicationViewersSheetPortal } from '@/components/publication-viewers-sheet-lazy';
import { StoryActionRail } from '@/components/story-action-rail';
import { ViewerExitButton } from '@/components/viewer-chrome';
import { RefusedContentBackdrop, RefusedContentNotice, refusalViewOf } from '@/components/refused-content';
import { isContentRefusal, useVisitorInvitation } from '@/components/visitor-invitation';
import { useViewerSwipe } from '@/components/viewer-chrome-gestures';
import { apiDeps } from '@/lib/api/deps';
import { markStoryViewedAction, useStatusMoods, useStoryFeed, useStoryPost } from '@/lib/api/query-stories';
import { moodOfAuthor } from '@/lib/export/scene/scene-export-branding-author';
import { attachmentSrc } from '@/lib/api/media-url';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import { documentAnnouncesSound } from '@/lib/canvas/document';
import { useOnline } from '@/lib/net/online';
import { storyRailParticipated, usePublicationParticipation } from '@/lib/view/publication-participation';
import { hasReactedToStory, STORY_DEFAULT_REACTION } from '@/lib/stories/reaction';
import { ADVANCED_STORY, entryAttribution } from '@/lib/view/content-open';
import { useLayerPresence } from '@/lib/view/layer-presence';
import { useStoryTelemetry } from '@/lib/telemetry/story-telemetry';
import { useReadingSession, useViewAttribution } from '@/lib/view/reading-telemetry';
import { resolveStoryCaption } from '@/lib/stories/caption';
import { servedStoryIndicator } from '@/lib/stories/language-availability';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { translate } from '@/lib/i18n-catalog';
import { resolveStoryMediaCaption } from '@/lib/stories/media-caption';
import { readerCardFraming } from '@/lib/stories/framing';

import { StoryBottomBar, StoryFullscreenExit, StoryPrismToggle, StoryTopBar } from './story-chrome';
import { CUBE_FACE_STYLE, StoryCubeFace, StoryCubeShade, storyBackgroundCss, storyCubeNeighbours } from './story-cube-face';
import { authorLabel, storyViewerIdentity } from './story-identity';
import { ProgressBars, StoryMediaLayer } from './story-parts';
import { useStoryCommentSettings } from './story-comment-settings';
import { useStoryActs } from './story-acts';
import { STORY_NOTICE_MS, StoryAnnouncement } from './story-announcement';
import { useStoryRemoval } from './story-removal';
import { useStoryRepost } from './story-repost';
import { StoryUnavailable } from './story-unavailable';
import { useStoryScrub } from './use-story-scrub';
import {
  currentStoryAt,
  groupForPlayback,
  nextPosition,
  playedStoryScene,
  positionCrossesAuthor,
  previousPosition,
  resolvePlayablePosition,
  resolvePosition,
  scopeToLiveStories,
  scopeToSingleGroup,
  slideDurationForScene,
  slideDurationMs,
  stableGroupOrder,
  storyEffectsBackgroundOf,
  storyMediaUrl,
  type StoryPlaybackStory,
} from '@/lib/stories/playback';
import { resolveStoryPlaybackHold } from '@/lib/stories/playback-hold';
import { storyChromeHeld, storyReaderPresentation } from '@/lib/stories/reader-session';
import { withCaptionVeil } from '@/lib/view/caption-veil';
import { useCommentsSheetHost } from '@/lib/view/use-comments-sheet-host';
import { useStoryMediaClaim } from '@/lib/view/story-media-claim';
import { useProfilePeekOpen } from '@/lib/view/profile-peek';
import { useStoryActionRail } from '@/lib/view/use-story-action-rail';
import { useStoryBookmark } from '@/lib/view/use-story-bookmark';
import { useStoryGestures } from '@/lib/view/use-story-gestures';
import { useInterruptionsFreezeStory } from '@/lib/view/use-interruptions-freeze-story';
import { useStoryFocusKeeper } from '@/lib/view/use-story-focus-keeper';
import { useStoryHiddenTabPause } from '@/lib/view/use-story-hidden-tab-pause';
import { useStoryLanguage } from '@/lib/view/use-story-language';
import { useStoryKeyboardShortcuts } from '@/lib/view/use-story-keyboard-shortcuts';
import { useStoryOwnerRail } from '@/lib/view/use-story-owner-rail';
import { useStorySend } from '@/lib/view/use-story-send';
import { useStoryGroupCube } from '@/lib/view/use-story-group-cube';
import { storyComposeDoor } from '@/lib/view/story-compose-door';
import { useStoryOpening } from '@/lib/view/use-story-opening';
import { chromeYields } from '@/lib/view/chrome-yields';
import { useContentShown } from '@/lib/view/use-content-shown';
import { sceneYieldOf, yieldingScene } from '@/lib/view/scene-yields';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';
import { useElementSize } from '@/lib/view/use-element-size';
import { useStoryObjectZoom } from '@/lib/view/use-story-object-zoom';
import { useLiveAnnouncer } from '@/lib/view/use-live-announcer';
import { leaveDepartureNotice } from '@/lib/view/departure-notice';
import { useReaderLanguages } from '@/lib/view/use-reader';
import { useParams, useSearch } from '@/lib/router';
import { currentHistory, reelsExitOf } from '@/lib/reels/exit';
import { useMediaSystemBars } from '@/lib/use-media-system-bars';
import { href, navigate } from '@/routes/route-table';
import '@/styles/story-reader.css';

/** L'hôte des scènes v3 (#6899) — chargé À LA DEMANDE, motif D-54 : une story
 * v1 ne paie ni ses lois (image seule, bandes, son de fond), ni le moteur. */
const StorySceneLayer = lazy(() => import('./story-scene-layer'));
/** La loupe du lecteur (#23000) — chargée au premier objet ouvert en grand, et
 * nommée HORS du préfixe `story-` : le motif du chunk `story_reader` compterait
 * sinon un fichier que l'ouverture du lecteur ne charge jamais. */
const ReaderLoupe = lazy(() => import('@/components/reader-loupe'));
/* Le fil de commentaires — `CommentsSheetPortal` (import ci-dessus) PARTAGE
 * l'appel `lazy()` et le montage `Suspense` avec `routes/reels.tsx` (#6484,
 * `publication-comments-sheet-lazy.tsx`), motif D-54. */

/**
 * **LE LECTEUR PLEIN ÉCRAN DE STORIES** (#5817, D-1) — la référence est le
 * code SwiftUI cité dans la spécification : `StoryViewerContainer.swift`,
 * `StoryViewerView.swift` (+`Content`, `+Header`, `+CanvasCaption`,
 * `+Canvas`), `StoryIndexResolver.swift`, `StoryPlaybackSkipResolver.swift`.
 * Les lois PURES vivent dans `lib/stories/{playback,gesture,caption}.ts`
 * (testées séparément) ; ce fichier ne fait que les COMPOSER contre le DOM.
 *
 * Périmètre #5817 : story TEXTE et IMAGE seulement. Canvas/scène riche,
 * réactions, commentaires, kebab, audio/vidéo de fond, swipe vertical de
 * fermeture et republication sont des COMPAGNONS hors tranche (§ 0 de la
 * spécification).
 *
 * **LE RETOUR MATÉRIEL N'UTILISE PAS `useBackDismiss`**, et c'est délibéré :
 * ce hook est fait pour une COUCHE MODALE posée sur un écran INCHANGÉ (il
 * pousse une entrée d'historique de MÊME URL puis la rend au démontage). Ici
 * le lecteur est une ROUTE : le retour matériel Android, comme le retour du
 * navigateur, remonte l'historique et le routeur re-rend la liste — le
 * mécanisme générique, celui de `/c/$conversation`. Y ajouter le hook
 * poserait une entrée fantôme `/story/…` qu'un retour ultérieur ferait
 * réapparaître.
 */

/** `StoryBackgroundValue` (`StoryBackgroundValue.swift:1-38`) — `"RRGGBB"` ou
 * `"gradient:RRGGBB:RRGGBB"`, validée par le SITE UNIQUE `backgroundCss`
 * (`lib/canvas/background.ts`, T6, #6899) que le moteur de scène partage
 * désormais avec ce fond v1 — et la face voisine du cube (#11198). */
function sceneBackground(background: string | null | undefined): CSSProperties {
  return { background: storyBackgroundCss(background) };
}

export default function StoryScreen() {
  const { post } = useParams<'/story/$post'>();
  /* Ouvrir une story arrête ce qui jouait ailleurs (#9586, `StoryMediaCoordinator.activate` iOS). */
  useStoryMediaClaim();
  useMediaSystemBars();
  const [currentId, setCurrentId] = useState(post);
  /**
   * **LA PORTÉE « UN SEUL GROUPE »** (revue de #6149, défaut majeur 3) —
   * `?scope=mine`, posé par les deux liens de `MyStoryCard`
   * (`routes/stories-mine.tsx`) : le lecteur ouvert depuis « Mes stories » ne
   * doit jamais passer à un AUTRE auteur, miroir
   * `StoryViewerRequest(singleGroup: true)` (`StoryTrayView.swift:75`).
   */
  const [search] = useSearch();
  const singleGroupScope = search.get('scope') === 'mine';

  /* Une NOUVELLE adresse sur la MÊME route (une notification ouverte pendant
     la lecture, un lien collé) change `post` sans remonter l'écran : sans
     cette synchronisation, le lecteur resterait sur la story précédente. La
     progression interne, elle, ne touche pas l'URL — le retour FERME le
     lecteur (critère de fin), il ne recule pas d'une story. */
  useEffect(() => {
    setCurrentId(post);
  }, [post]);

  const session = useStore(sessionStore, (s) => s.session);
  const viewer = useMemo(() => resolveViewer({ source: apiDeps.source, session }), [session]);
  /* LE VISITEUR D'UN LIEN PARTAGÉ (#9149) — sans compte, le corpus des stories
     (`requiredAuth`) ne se lit pas : il est VIDE d'office, ce qui arme la
     troisième marche (`useStoryPost`, `GET /posts/:id`) sur la story nommée. */
  const visitor = viewer.id === null || viewer.isAnonymous;
  const reader = useReaderLanguages();
  const online = useOnline();
  const interfaceLanguage = currentInterfaceLanguage();
  const feed = useStoryFeed({ enabled: !visitor });

  /* L'ORDRE DES AUTEURS EST FIGÉ À L'OUVERTURE (`stableGroupOrder`,
     `lib/stories/playback.ts`) : le rang d'un groupe dépend de `hasUnseen`,
     que la lecture fait basculer — un corpus rafraîchi en cours de route
     reclasserait les groupes sous le lecteur et le ferait FERMER au lieu de
     passer à l'auteur suivant. Le contenu reste frais ; seul le rang est gelé. */
  /**
   * **LA TROISIÈME MARCHE DE LA CASCADE** (#5817, revue-correction, défaut
   * 4) — miroir de `StoryViewerContainer.swift:297-352`. `loadStoryFeed` ne
   * sert que les 50 stories les plus récentes ; une story partagée par LIEN
   * mais hors de cette fenêtre (l'exact cas que `parity.md:411` qualifie
   * « lien partageable publiquement ») ne s'y trouve jamais, quel que soit
   * l'état du réseau. `primaryGroups`/`primaryRawPosition` mesurent CE
   * MANQUE sur le corpus principal SEUL, avant tout repli — c'est ce
   * verdict, jamais un simple « le corpus est là », qui arme le repli.
   */
  const primaryGroups = useMemo(
    () => groupForPlayback(feed.data ?? [], { viewerId: viewer.id ?? undefined }),
    [feed.data, viewer.id],
  );
  const primaryRawPosition = useMemo(() => resolvePosition(primaryGroups, currentId), [primaryGroups, currentId]);
  const hasCorpus = visitor || feed.data !== undefined;
  const needsFallbackFetch = hasCorpus && primaryRawPosition === null;
  const fallback = useStoryPost(currentId, { enabled: needsFallbackFetch });

  const frozenOrder = useRef<readonly string[]>([]);
  const groups = useMemo(() => {
    const alreadyPresent = feed.data?.some((story) => story.id === fallback.data?.id) ?? false;
    const fresh =
      fallback.data === undefined || alreadyPresent
        ? primaryGroups
        : groupForPlayback([...(feed.data ?? []), fallback.data], { viewerId: viewer.id ?? undefined });
    /* Une story peinte depuis sa CARTE avant le corpus (#22630) ne gèle pas l'ordre : seul le corpus le fait. */
    if (frozenOrder.current.length === 0 && hasCorpus) frozenOrder.current = fresh.map((g) => g.authorId);
    return stableGroupOrder(fresh, frozenOrder.current);
  }, [primaryGroups, fallback.data, feed.data, viewer.id, hasCorpus]);

  /* `scopeToSingleGroup` NARROWS le tableau AVANT toute navigation : c'est ce
     qui fait fermer `nextPosition` en fin de mon groupe au lieu de passer à
     l'auteur suivant, sans ajouter de branche à cette loi pure. */
  const scopedGroups = useMemo(() => {
    const live = scopeToLiveStories(groups, { keeping: [post, currentId], now: Date.now() });
    return singleGroupScope ? scopeToSingleGroup(live, currentId) : live;
  }, [groups, singleGroupScope, post, currentId]);

  const rawPosition = useMemo(() => resolvePosition(scopedGroups, currentId), [scopedGroups, currentId]);
  const playablePosition = useMemo(
    () => (rawPosition === null ? null : resolvePlayablePosition(scopedGroups, rawPosition, Date.now())),
    [scopedGroups, rawPosition],
  );

  const leaving = useRef<string | null>(null);
  const closeViewer = useCallback(() => {
    if (leaving.current === post) return;
    leaving.current = post;
    if (reelsExitOf(currentHistory()) === 'back') {
      window.history.back();
      return;
    }
    navigate(href(singleGroupScope ? 'storiesMine' : 'list'), true);
  }, [singleGroupScope, post]);

  /* LE SAUT DES ILLISIBLES (§ 1.2) — reconcilie l'ÉTAT après chaque
     changement de position : la story ciblée peut être expirée ou vide, et
     `resolvePlayablePosition` dit où aller à la place, ou `'close'` quand la
     liste entière l'est. */
  useEffect(() => {
    if (playablePosition === 'close') {
      closeViewer();
      return;
    }
    if (playablePosition === null || rawPosition === null) return;
    if (playablePosition.groupIndex === rawPosition.groupIndex && playablePosition.storyIndex === rawPosition.storyIndex) return;
    const skippedTo = currentStoryAt(scopedGroups, playablePosition);
    if (skippedTo !== undefined) setCurrentId(skippedTo.id);
  }, [playablePosition, rawPosition, scopedGroups, closeViewer]);

  const group = playablePosition !== null && playablePosition !== 'close' ? scopedGroups[playablePosition.groupIndex] : undefined;
  const currentStory: StoryPlaybackStory | undefined =
    playablePosition !== null && playablePosition !== 'close' ? currentStoryAt(scopedGroups, playablePosition) : undefined;

  const advance = useCallback(
    (direction: 'previous' | 'next') => {
      if (playablePosition === null || playablePosition === 'close') return;
      const target =
        direction === 'next'
          ? nextPosition(scopedGroups, playablePosition, Date.now())
          : previousPosition(scopedGroups, playablePosition);
      if (target === 'close') {
        closeViewer();
        return;
      }
      if (target === null) return;
      const story = currentStoryAt(scopedGroups, target);
      if (story !== undefined) setCurrentId(story.id);
    },
    [scopedGroups, playablePosition, closeViewer],
  );

  const media = currentStory?.media?.[0];
  const mediaUrl = media === undefined ? '' : storyMediaUrl(media);
  const mediaSrc = mediaUrl === '' ? '' : attachmentSrc(mediaUrl);
  const hasMedia = (currentStory?.media?.length ?? 0) > 0;

  /**
   * **LA PORTE v3** (§ 1.2 de la spécification `stories-lecteur`) — un
   * document canvas v3 (`storyEffects`) se rend par le MÊME moteur que le
   * fil (`StorySceneLayer` → `ScenePlayer`, D-79) ; `null` retombe sur le
   * chemin v1 INCHANGÉ (`StoryMediaLayer`).
   */
  const playedScene = useMemo(() => (currentStory === undefined ? null : playedStoryScene(currentStory)), [currentStory]);
  const sceneDocument = playedScene?.document ?? null;
  const firstScene = sceneDocument?.scenes[0];
  const openingRef = useStoryOpening({ storyId: currentStory?.id, opening: firstScene?.opening });

  /* LE CHOIX DE LANGUE DU LECTEUR (#7114, `use-story-language.ts`) — UNE
     seule valeur remise à TOUT ce qui rend un texte. `canRequestTranslation:
     false` en tranche 1 (tranche 2 : `viewer.kind === 'registered' && online`). */
  const language = useStoryLanguage({
    story: currentStory,
    document: sceneDocument,
    readerLanguages: reader.languages,
    canRequestTranslation: false,
  });
  /** La scène a-t-elle un son à couper ? Appris de la couche de scène (chargée
   * à la demande), qui seule connaît le porteur et l'élection de la piste.
   * La réponse porte l'IDENTITÉ de la story qui l'a donnée : une remise à zéro
   * « à chaque story » dans l'effet du lecteur s'exécuterait APRÈS l'effet de
   * la couche (les effets d'un enfant passent avant ceux du parent) et
   * effacerait la réponse de la story qu'on vient d'ouvrir. */
  const [soundAvailability, setSoundAvailability] = useState<{ readonly storyId: string; readonly available: boolean } | null>(null);
  const showsSound =
    sceneDocument !== null && soundAvailability !== null && soundAvailability.storyId === currentStory?.id && soundAvailability.available;
  const [observeScene, sceneSize] = useElementSize();
  /* La zone sûre haute en PIXELS (`topInset` du plateau iOS) : une sonde de
     hauteur `var(--safe-top)`, mesurée comme le reste — jamais une seconde
     source de la valeur que la coque pose. */
  const [observeSafeTop, safeTopSize] = useElementSize();
  /** Muet VIEWER (`isGlobalMuted = false`, `StoryViewerView.swift:165`) — le
   * son joue par défaut et le muet survit aux avances. Un refus de la
   * politique de lecture automatique (ouverture par lien, sans geste) le
   * pose à `true` : le bouton dit alors la vérité, et le toucher est le geste
   * qui autorise le son. */
  const [storySoundMuted, setStorySoundMuted] = useState(false);
  const muteBlockedPlayback = useCallback(() => setStorySoundMuted(true), []);
  const toggleSound = useCallback(() => setStorySoundMuted((m) => !m), []);
  /* LA NOTE DU CRÉDIT EST LE MUET (#9698) dès que la scène annonce un son de
     fond : le rail ne garde son bouton « Son » que pour une scène sans crédit
     (la piste propre d'une vidéo de fond). */
  const noteMutes = showsSound && documentAnnouncesSound(sceneDocument);
  const soundControl = useMemo(
    () => (noteMutes ? { muted: storySoundMuted, onToggle: toggleSound, probe: { 'data-story-sound-toggle': '' } as const } : undefined),
    [noteMutes, storySoundMuted, toggleSound],
  );

  const [paused, setPaused] = useState(false);
  /* CHROME VISIBLE ⇔ NI PLEIN ÉCRAN, NI PAUSE D'APPUI LONG (#21966,
     `lib/stories/reader-session.ts`) : `chromeHidden` est la pause par APPUI
     LONG, levée à la reprise ; une pause d'une autre cause (double tap, onglet
     caché, appel) laisse l'en-tête lisible. `fullscreen` est la session
     ouverte en glissant vers le haut : elle survit aux changements de story. */
  const [chromeHidden, setChromeHidden] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [captionUnfoldedFor, setCaptionUnfoldedFor] = useState<string | null>(null);
  const captionExpanded = currentStory !== undefined && captionUnfoldedFor === currentStory.id;
  const readerSession = { fullscreen, holdPaused: chromeHidden };
  const chromeHeld = storyChromeHeld(readerSession);
  const [mediaFailed, setMediaFailed] = useState(false);
  /** Le fil de commentaires, ouvert par « Commentaires » ou par « Répondre »
   * — une seule zone de saisie pour les deux (spécification porteur du
   * 2026-05-28, citée par `StoryComposerBarView`). La loi d'hôte (focus,
   * fermeture au changement de story) est PARTAGÉE avec le lecteur des Réels
   * (#6484, `use-comments-sheet-host.ts`) — un second `commentsOpen` inline
   * ici l'aurait dupliquée. */
  const commentsHost = useCommentsSheetHost(currentStory?.id);
  const commentsOpen = commentsHost.postId !== null;
  const openComments = useCallback(() => {
    if (currentStory !== undefined) commentsHost.open(currentStory.id);
  }, [currentStory, commentsHost.open]);
  const showsImage = mediaSrc !== '' && !mediaFailed;
  /**
   * « PRÊT » ET LA DURÉE APPARTIENNENT À UNE STORY, et portent son identité
   * (#6899, revue-correction). Les remettre à zéro dans l'effet « à chaque
   * story » ci-dessous était une COURSE : les effets d'un enfant passent avant
   * ceux du parent, donc une couche de scène déjà chargée qui se déclare prête
   * à son montage (un fond de couleur, une image en cache) était ÉCRASÉE par
   * la remise à zéro de la story qu'elle venait d'ouvrir — la barre restait à
   * 0. Une valeur étiquetée par story ne se remet jamais à zéro : elle cesse
   * simplement de valoir pour la suivante.
   */
  const [readyStoryId, setReadyStoryId] = useState<string | null>(null);
  const contentReady =
    currentStory !== undefined && (readyStoryId === currentStory.id || (sceneDocument === null && mediaSrc === ''));
  /** LA DURÉE DU MÉDIA COURANT (#6836) — `null` tant que le décodeur ne l'a pas
   * annoncée, et pour toute story qui n'en porte pas. `slideDurationMs` traite
   * `null` comme « pas de média » et rend le plancher : une story de texte garde
   * donc exactement les 6 s qu'elle avait. Sans cette étiquette, la durée du
   * clip précédent gouvernerait la diapositive suivante. */
  const [mediaDuration, setMediaDuration] = useState<{ readonly storyId: string; readonly ms: number } | null>(null);
  const mediaDurationMs = currentStory !== undefined && mediaDuration?.storyId === currentStory.id ? mediaDuration.ms : null;
  /* L'ÉTAT PRÉCÉDENT est rendu tel quel quand rien ne change : `StoryMediaLayer`
     annonce la durée depuis une réf de rappel EN LIGNE, rappelée à CHAQUE
     rendu (#6866). Un objet neuf à chaque annonce relançait un rendu, qui
     relançait l'annonce — une boucle sans fin, mesurée (`check-feed-media` figé
     sur `/story/st-video`, moteur de rendu à 100 % pendant vingt minutes). */
  const reportMediaDuration = useCallback((storyId: string, ms: number) => {
    setMediaDuration((current) => (current !== null && current.storyId === storyId && current.ms === ms ? current : { storyId, ms }));
  }, []);
  const elapsedRef = useRef(0);
  const startTsRef = useRef(0);
  /* LE BUFFER GÈLE LA BARRE EN PHASE (#6925, `setPlaybackStalled` d'iOS), porté par la story. */
  const [stalledStoryId, setStalledStoryId] = useState<string | null>(null);
  const stalled = currentStory !== undefined && stalledStoryId === currentStory.id;
  const stalledRef = useRef(stalled);
  stalledRef.current = stalled;
  const noteProgressing = useCallback((storyId: string, progressing: boolean) => {
    setStalledStoryId((current) => (progressing ? (current === storyId ? null : current) : storyId));
  }, []);
  const markedRef = useRef<Set<string>>(new Set());
  const painterRef = useRef<SceneScrubPainter | null>(null);
  /** Le segment actif se parcourt au doigt (#7879) — loi d'hôte extraite. */
  const scrub = useStoryScrub({ storyId: currentStory?.id, elapsedRef, startTsRef });
  /** Ce qui retient la story (#9821) — lu par le minuteur à la fin du tour. */
  const holdRef = useRef<ReturnType<typeof resolveStoryPlaybackHold>>(null);

  /** L'UNIQUE écriture de la progression — hors de React, à chaque image. */
  const paintProgress = useCallback((ratio: number) => painterRef.current?.(ratio), []);

  useEffect(() => {
    elapsedRef.current = 0;
    startTsRef.current = performance.now();
    setPaused(false);
    setChromeHidden(false);
    setMediaFailed(false);
    paintProgress(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStory?.id]);

  useEffect(() => {
    if (currentStory === undefined) return;
    if (visitor || markedRef.current.has(currentStory.id)) return;
    markedRef.current.add(currentStory.id);
    void markStoryViewedAction(currentStory.id);
  }, [currentStory, visitor]);
  /* L'IMPRESSION, LA DURÉE ET LA SÉANCE DE LA STORY (#10401) — la vue
     d'ouverture d'un compte part ci-dessus (l'anneau s'éteint tout de suite) ;
     celle d'un visiteur part ici, sous son jeton. La première story porte la
     provenance d'entrée du lecteur, les suivantes l'enchaînement (#10483). */
  const entry = useViewAttribution();
  const [attributionOf] = useState(() => entryAttribution(entry, ADVANCED_STORY));
  useReadingSession({
    postId: currentStory?.id,
    active: currentStory !== undefined,
    contentType: 'STORY',
    surface: 'story',
    impressionSource: 'story',
    openView: visitor,
    attribution: attributionOf,
  });
  /* LES GESTES DU LECTEUR (#10506) — le tap et la sortie de l'utilisateur ;
     l'avance automatique n'en est pas un. */
  const storyTelemetry = useStoryTelemetry({
    storyId: currentStory?.id,
    slideIndex: playablePosition !== null && playablePosition !== 'close' ? playablePosition.storyIndex : undefined,
    slideCount: group?.stories.length,
    elapsedMs: () => elapsedRef.current + (paused ? 0 : performance.now() - startTsRef.current),
  });
  const cubeCommitRef = useRef<(direction: 'previous' | 'next') => boolean>(() => false);
  const cubeFromTapRef = useRef(false);
  const userAdvance = useCallback(
    (direction: 'previous' | 'next') => {
      const crosses = playablePosition !== null && playablePosition !== 'close' && positionCrossesAuthor(scopedGroups, playablePosition, direction, Date.now());
      if (crosses && cubeCommitRef.current(direction)) {
        cubeFromTapRef.current = true;
        return;
      }
      storyTelemetry.noteTap(direction);
      advance(direction);
    },
    [storyTelemetry, advance, playablePosition, scopedGroups],
  );
  const dismissByUser = useCallback(() => {
    storyTelemetry.noteExit();
    closeViewer();
  }, [storyTelemetry, closeViewer]);
  const enterFullscreen = useCallback(() => setFullscreen(true), []);
  const leaveFullscreen = useCallback(() => setFullscreen(false), []);

  const pause = useCallback(() => {
    setPaused((was) => {
      if (!was) elapsedRef.current += performance.now() - startTsRef.current;
      return true;
    });
  }, []);
  const resume = useCallback(() => {
    setPaused((was) => {
      if (was) startTsRef.current = performance.now();
      return false;
    });
    setChromeHidden(false);
  }, []);

  /* UNE SEULE VALEUR POUR LA BARRE ET POUR L'AVANCE (#6836) — iOS l'exige
     explicitement (« Garantit que progress bar et auto-advance utilisent la
     MÊME valeur », `StoryViewerView+Content.swift`) : deux sources donneraient
     une barre qui ment sur ce qui reste. Ici c'est structurel — `ratio`
     gouverne les deux, et le slider du segment (#7879) parcourt CETTE durée. */
  const dureeMs =
    sceneDocument !== null ? slideDurationForScene({ scene: firstScene ?? {}, mediaDurationMs }) : slideDurationMs({ mediaDurationMs });

  useEffect(() => {
    if (currentStory === undefined || paused || scrub.scrubbing || !contentReady) return;
    let raf = 0;
    let last = performance.now();
    const tick = () => {
      // Le temps passé en buffer ne compte pas : le départ recule d'autant.
      const now = performance.now();
      if (stalledRef.current) startTsRef.current += now - last;
      last = now;
      const elapsed = elapsedRef.current + (performance.now() - startTsRef.current);
      const ratio = Math.min(1, elapsed / dureeMs);
      paintProgress(ratio);
      if (ratio >= 1) {
        if (holdRef.current !== 'loop') {
          advance('next');
          return;
        }
        /* En boucle : la story repart de zéro, la barre suit à l'image suivante. */
        scrub.onScrub(0);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [currentStory, paused, scrub.scrubbing, scrub.onScrub, contentReady, dureeMs, advance, paintProgress]);

  /* L'ONGLET CACHÉ NE CONSOMME PAS UNE STORY — extrait dans
     `use-story-hidden-tab-pause.ts` (§ budget de la spécification #7116),
     comportement INCHANGÉ. */
  useStoryHiddenTabPause({ paused, pause, resume });
  /* UN APPEL OU LA VOIX D'UN TALKIE GÈLE LA STORY (#8727, #21129) — elle reprend en place à la fin. */
  useInterruptionsFreezeStory({ paused, pause, resume });

  /**
   * **CE QUE LE GESTE DE RÉACTION APPREND DOIT S'ENTENDRE** (#7112, revue).
   * `performStoryReaction` distingue trois issues — parti, POSÉ MAIS NON
   * CONFIRMÉ (réseau, 5xx, 429), REFUSÉ et défait — et rendait ses deux clés
   * (`STORY_REACTION_PENDING`, `STORY_REACTION_FAILED`) à un appelant qui les
   * JETAIT (`void storyReactionAction(...)`). Mesuré : aucun site du dépôt ne
   * lisait ces clés. Un refus permanent retirait donc le cœur SANS un mot —
   * indiscernable d'un second tap — et un geste hors ligne ressemblait à un
   * geste confirmé. C'est la « loi qui calcule une valeur que personne ne
   * lit », et le remède est celui que les Réels emploient déjà sur la MÊME
   * grammaire d'issues (`usePostGesture` → `reels.tsx`) : une région
   * `role="status"` unique, la dernière annonce gagnant (`useLiveAnnouncer`).
   */
  const { text: announcement, announce } = useLiveAnnouncer(STORY_NOTICE_MS);

  /**
   * **LE PLAN AUTEUR** (#7116) — « Vues », « Partager », « Enregistrer ».
   * La loi vit dans `use-story-owner-rail.ts` (feuille « Vues »,
   * téléchargement + livraison de l'export, idempotence du job) : ce lecteur
   * ne fait que la BRANCHER sur SA région d'annonce, exactement
   * comme `commentsHost` deux blocs plus haut. Déclaré ICI, AVANT le clavier,
   * pour que `viewersOpen` puisse rejoindre la cession `layerOpen`.
   */
  const moods = useStatusMoods({ enabled: !visitor });
  const exportBranding = useMemo(() => ({ viewerId: viewer.id, mood: moodOfAuthor(moods.data, currentStory?.author?.id) }), [viewer.id, moods.data, currentStory?.author?.id]);
  const ownerRail = useStoryOwnerRail({ story: currentStory, online, announce, language: interfaceLanguage, preferredLanguages: language.prism, branding: exportBranding });
  const viewersOpen = ownerRail.viewers.postId !== null;
  /* « ENVOYER » (#8884) : la feuille d'envoi commune, ouverte avec la story
     regardée ; la story boucle dessous (`engaged` plus bas, #9821). */
  /* « Partager » vit DANS la feuille d'envoi (#21307) : le fichier composé de MA story y passe. */
  /* « Enregistrer » vit au menu « … » seul, comme iOS (#25787) : le rail n'en montre que l'anneau. */
  const { share: ownerShareOut, save: ownerSave, ...ownerRailHandlers } = ownerRail.handlers;
  const storySend = useStorySend(currentStory, { shareOut: ownerShareOut });
  /* L'ANNEAU DU CŒUR SUR CHAQUE GESTE DÉJÀ FAIT (directive porteur
     2026-10-01) : la réaction vient de la story servie (`currentUserReactions`,
     tout émoji), le commentaire et l'envoi de ce que le lecteur a fait pendant
     la session — la passerelle ne les sert pas sur une story. */
  const participationMarks = usePublicationParticipation(currentStory?.id);
  const profilePeekOpen = useProfilePeekOpen();
  const sheetOpen = commentsOpen || viewersOpen;
  /* LES GESTES COMMUNS DES PLEIN ÉCRANS (#8879, `viewer-chrome-gestures.ts`) :
     glisser vers le BAS ferme — le geste de sortie d'iOS
     (`StoryViewerView+Canvas.swift`, `.dismissViewer`) et celui de la
     visionneuse de médias —, glisser à l'HORIZONTALE tourne le CUBE vers
     l'auteur voisin (#11198, `use-story-group-cube.ts`), au doigt et
     annulable ; les tiers gauche/droit tapés gardent la story précédente /
     suivante. Une feuille ouverte réclame le doigt. */
  const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
  const neighbours = useMemo(
    () => storyCubeNeighbours({ groups: scopedGroups, position: playablePosition === 'close' ? null : playablePosition, now: Date.now() }),
    [scopedGroups, playablePosition],
  );
  const cube = useStoryGroupCube({
    neighbours,
    storyId: currentStory?.id,
    rtl,
    paused,
    pause,
    resume,
    /* Le cube atterrit d'un GLISSÉ (`swipe_next_author`) ou du toucher de bord
       qui l'a engagé (`userAdvance`, qui reste un tap) — #21966. */
    onLand: (storyId, direction) => {
      if (cubeFromTapRef.current) storyTelemetry.noteTap(direction);
      else storyTelemetry.noteAuthorSwipe(direction);
      cubeFromTapRef.current = false;
      setCurrentId(storyId);
    },
  });
  cubeCommitRef.current = cube.commit;
  const sceneRef = useCallback((element: HTMLDivElement | null) => {
    observeScene(element);
    cube.faceRef(element);
  }, [observeScene, cube.faceRef]);
  const swipe = useViewerSwipe({ onDismiss: fullscreen ? leaveFullscreen : dismissByUser, onUp: enterFullscreen, horizontal: cube.horizontal, enabled: !(sheetOpen || profilePeekOpen), rtl });
  /* LES GESTES (§ 1.3) — EXTRAITS dans `use-story-gestures.ts` (§ budget,
     #7114 ; rationale complète là-bas) : trois bandes, appui posé = pause, le
     relâchement ne reprend pas, le tap suivant reprend sans naviguer ; le
     balayage commun des plein écrans (`swipe`) y est relayé aux mêmes points
     qu'avant ; `dismissLayer` AVALE le tap qui ferme la barre rapide des
     langues (« un toucher n'importe où les referme »). Une feuille ouverte
     (commentaires ou « Vues ») est une couche : un toucher dedans ne reprend
     ni n'avance la story dessous. */
  /* LA LOUPE (#23000) : un appui long ou un pincement sur un objet posé l'ouvre
     en grand, la story en pause ; fermer rend la lecture. */
  const objectZoom = useStoryObjectZoom({ storyId: currentStory?.id, document: sceneDocument, paused, pause, resume });
  const gestures = useStoryGestures({
    paused,
    pause,
    resume,
    advance: userAdvance,
    setChromeHidden,
    onHoldPause: storyTelemetry.noteHoldPause,
    zoomAt: objectZoom.openAt,
    layerOpen: sheetOpen || objectZoom.open,
    swipe: swipe.handlers,
    dismissLayer: () => {
      if (!language.barOpen) return false;
      language.closeBar();
      return true;
    },
  });
  /* UNE loi (#8601, `chrome-yields.ts`) : feuille ouverte ou appui long ⇒
     l'en-tête, la légende et le rail cèdent ENSEMBLE ; feuille et média restent. */
  const chromeYielded = chromeYields({ sheetOpen, held: chromeHeld });
  /* LA SCÈNE CÈDE AUSSI (#8643, `scene-yields.ts`) : floutée pendant qu'on lit
     le fil (ou les vues). Écrire ne la réduit plus : la zone de commentaires
     MONTE avec le composeur et le clavier (#9894, `comments-zone.ts`), et
     recouvrirait une scène réduite au-dessus d'elle. */
  const scene = yieldingScene({
    yieldTo: sceneYieldOf({ sheetOpen, writing: false }),
    scale: 1,
    anchorTop: safeTopSize.height,
    reducedMotion: prefersReducedMotion(),
  });
  const sceneStyle = withCaptionVeil(scene.style, { expanded: captionExpanded, reducedMotion: prefersReducedMotion() });

  /* EXTRAIT dans `use-story-keyboard-shortcuts.ts` (§ budget, #7116) —
     comportement INCHANGÉ, sauf `layerOpen` qui gagne `viewersOpen` :
     une flèche tapée pendant que « Vues » est ouverte ne doit pas faire
     avancer la story recouverte (D-91, même loi que la feuille de
     commentaires). */
  const layerOpen = sheetOpen || profilePeekOpen || storySend.sheetOpen || language.barOpen || objectZoom.open;
  const languageBar = useLayerPresence(language.barOpen ? true : null);
  useStoryKeyboardShortcuts({
    advance: userAdvance,
    paused,
    pause,
    resume,
    closeViewer: fullscreen ? leaveFullscreen : dismissByUser,
    showsSound,
    onToggleMute: toggleSound,
    layerOpen,
  });

  /* UNE SURFACE PAR-DESSUS LA STORY LA FAIT BOUCLER (#9821) — commentaires
     (et leur composeur), « Vues », profil, menu « … », feuille d'envoi, barre
     des langues, et la session PLEIN ÉCRAN (#21966) : la story JOUE, et à sa fin repart à son début au lieu de
     passer à la suivante (le composeur ne change jamais de publication à
     mi-phrase). Seule la pause demandée la fige. */
  const [optionsOpen, setOptionsOpen] = useState(false);
  const leaveWithNotice = useCallback(
    (notice: string) => {
      leaveDepartureNotice(notice);
      dismissByUser();
    },
    [dismissByUser],
  );
  const removal = useStoryRemoval({ storyId: currentStory?.id, authorId: visitor ? undefined : group?.authorId, isMine: group?.isMine === true, announce, onRemoved: leaveWithNotice });
  const acts = useStoryActs({
    storyId: currentStory?.id,
    isMine: group?.isMine === true,
    visitor,
    authorName: group === undefined ? '' : authorLabel(group),
    announce,
    onDeleted: leaveWithNotice,
  });
  const commentSettings = useStoryCommentSettings({ storyId: currentStory?.id, isMine: group?.isMine === true, announce });
  const storyRepost = useStoryRepost({ storyId: currentStory?.id, isMine: group?.isMine === true, announce });
  const engaged = layerOpen || optionsOpen || removal.open || acts.open || storyRepost.open || captionExpanded;
  const hold = resolveStoryPlaybackHold({ paused, engaged, fullscreen });
  holdRef.current = hold;

  /* LE RAIL D'ACTIONS, CÔTÉ HÔTE — le GEL et les GESTIONNAIRES vivent dans
     `use-story-action-rail.ts` (§ budget, #7114) ; ce lecteur BRANCHE ce
     qu'il sait FAIRE, comme `commentsHost`/`ownerRail` ci-dessus.
     `translations.available` = `language.offersTranslations`. */
  /* « Créer avec ce média » (#9953) : au menu « … » seul, sur la story d'autrui, comme iOS (#25787). */
  const onCompose = useMemo(() => {
    const compose = group?.isMine === true ? undefined : storyComposeDoor({ story: currentStory, announce: (key) => announce(translate(interfaceLanguage, key)) });
    return compose === undefined ? undefined : () => void compose();
  }, [currentStory, group?.isMine, announce, interfaceLanguage]);
  const bookmarkHandlers = useStoryBookmark({ story: currentStory, language: interfaceLanguage, announce });
  const rail = useStoryActionRail({
    story: currentStory,
    isOwnStory: group?.isMine === true,
    visitor,
    showsSound: showsSound && !noteMutes,
    toggleSound,
    announce,
    language: interfaceLanguage,
    openComments,
    ownerHandlers: ownerRailHandlers,
    forwardHandlers: storySend.handlers,
    repostHandlers: storyRepost.handlers,
    bookmarkHandlers,
    translations: { available: language.offersTranslations, onOpen: language.openBar },
  });

  const resolvedContent = useMemo(() => {
    if (currentStory === undefined) return null;
    return resolveStoryCaption({
      preferredLanguages: language.prism,
      originalLanguage: currentStory.originalLanguage,
      translations: currentStory.translations,
      content: currentStory.content ?? '',
    });
  }, [currentStory, language.prism]);

  /* LA PASTILLE DU PRISME (D-99, #7114) — dit la langue SERVIE par l'AUTO
     (`reader.languages`, jamais le choix courant : sinon la pastille
     disparaîtrait dès qu'on montre l'original et ne pourrait plus revenir). */
  const languageIndicator = useMemo(
    () =>
      currentStory === undefined
        ? null
        : servedStoryIndicator({
            content: currentStory.content,
            originalLanguage: currentStory.originalLanguage,
            translations: currentStory.translations,
            document: sceneDocument,
            prism: reader.languages,
          }),
    [currentStory, sceneDocument, reader.languages],
  );

  /**
   * **LA LÉGENDE DU MÉDIA** (#6944) — `PostMedia.caption`, un contenu
   * DISTINCT de `resolvedContent` ci-dessus (`Post.content`) : « une story
   * n'a pas de `content` mais l'image ou la vidéo de fond peut avoir une
   * légende » (directive porteur 2026-09-17). La passerelle la sert et la
   * traduit depuis #6280 ; personne ne la RENDAIT — la question du cycle 122
   * (« qui AFFICHE ce que le résolveur élit ? ») restée sans réponse.
   *
   * La descente passe par le site existant (`resolveStoryMediaCaption` →
   * `resolveMediaCaption`, `lib/api/prism.ts`), jamais une boucle réécrite, et
   * la règle de DÉRIVATION de `caption.ts` ne s'y applique pas : elle juge un
   * `Post.content` qui redit les calques, pas une légende qui a son sujet.
   */
  /* LA CARTE DES ADRESSES SUIVIES (#9074), décodée UNE fois : elle couvre le
     corps, les textes de scène et chaque légende de média de la story. */
  const trackingLinks = useMemo(() => (currentStory === undefined ? [] : trackingLinksOf(currentStory)), [currentStory]);

  const resolvedMediaCaption = useMemo(
    () => resolveStoryMediaCaption({ media, preferredLanguages: language.prism }),
    [media, language.prism],
  );

  /* CACHE-FIRST : le squelette n'apparaît que sur un cache VIDE. Un échec de
     rafraîchissement EN ARRIÈRE-PLAN (le corpus est déjà là, la fenêtre
     reprend le focus, le réseau tombe) ne doit RIEN détruire — le premier jet
     posait `notFound` dès `feed.isError`, ce qui remplaçait une story en cours
     de lecture par « Story introuvable ».
     `resolvingFallback` (#5817, revue-correction, défaut 4) ÉTEND ce même
     principe à la 3ᵉ marche : tant qu'elle est EN VOL (`needsFallbackFetch`,
     déclaré plus haut avec `primaryGroups`), afficher « introuvable » serait
     précisément le faux négatif que la cascade iOS existe pour éviter — le
     verdict n'est dû qu'après son retour, succès ou échec — jamais sur une
     requête encore en vol, quelle que soit la lenteur du réseau (#9172 : sous
     le seul délai du transport, plus aucun de 2,5 s). */
  const resolvingFallback = needsFallbackFetch && fallback.isPending;
  /* Une story déjà en main — sa carte (#22630) — se joue pendant que le corpus et la marche se lisent. */
  const loading = currentStory === undefined && ((!hasCorpus && !feed.isError) || resolvingFallback);
  /* `playablePosition === 'close'` n'est PAS « introuvable » : c'est la
     fermeture que l'effet ci-dessus est en train d'exécuter. L'afficher, même
     une image, ferait clignoter un refus là où le lecteur se referme. */
  const notFound = !loading && playablePosition !== 'close' && (currentStory === undefined || group === undefined);
  /* Refusée par la passerelle (403/404, D-6) — jamais une panne, qui garde
     « Réessayer » ci-dessous. Un refus se présente comme un réel refusé
     (#10314, #10318) : l'invitation pour un visiteur, la notice pour un membre,
     sur le même noir. */
  const refused = notFound && isContentRefusal(fallback.error);
  const refusalView = refused ? refusalViewOf({ visitor }) : null;
  const visitorRefused = refusalView === 'invitation';
  useContentShown(contentReady || notFound || playablePosition === 'close');
  useEffect(() => preloadCommentsSheet(), []);
  const invitation = useVisitorInvitation({ kind: 'story', state: currentStory !== undefined ? 'served' : visitorRefused ? 'refused' : 'pending' });

  /* L'IDENTITÉ DE L'AUTEUR (photo, nom, heure, profil, crédit) — extraite dans `story-identity.ts`. */
  const identity = storyViewerIdentity({ group, story: currentStory, language: interfaceLanguage });
  /* La story passe, le focus reste dans le lecteur (#25828). */
  const focusKeeper = useStoryFocusKeeper();

  return (
    <div
      ref={focusKeeper}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={translate(interfaceLanguage, 'stories.title')}
      className="fixed inset-0 flex flex-col"
      style={{ background: 'var(--color-media-backdrop)', color: 'var(--color-on-media)', colorScheme: 'dark', zIndex: 200 }}
    >
      {/* LA CROIX DES ÉTATS D'ATTENTE LIT L'ENCOCHE, comme celle du chemin
          chargé (#7040). Elle était posée à `top-3` SEC, pendant que le chrome
          de la story, douze lignes plus bas, lit bien `--safe-top` : sur une
          coque à encoche, la seule porte de sortie d'un « Chargement… » ou d'une
          « Story introuvable » passait SOUS la barre d'état. Une divergence
          interne à un même fichier, et sur l'état où l'utilisateur a le plus
          besoin de sortir. Le `12px` conserve l'espacement de `top-3` quand il
          n'y a pas d'encoche : rien ne bouge là où rien n'était cassé. */}
      <div className="pointer-events-none absolute end-3" style={{ top: 'calc(var(--safe-top, 0px) + 12px)', zIndex: 2 }}>
        {loading || (notFound && refusalView !== 'notice') ? <ViewerExitButton exit={{ kind: 'close', label: translate(interfaceLanguage, 'common.close'), onExit: closeViewer }} /> : null}
      </div>

      {/* L'UNIQUE RÉGION VIVANTE DU LECTEUR — l'issue d'un geste s'y dit, et
          nulle part ailleurs (D-11 : jamais deux notifications pour un même
          événement). Elle vit à la RACINE, hors du bloc conditionnel de la
          scène : une région live démontée entre l'annonce et sa lecture n'est
          jamais annoncée, et le corpus change sous elle à chaque avance. */}
      <StoryAnnouncement text={announcement} />

      {loading ? (
        <div className="grid flex-1 place-items-center" role="status">
          <div className="grid gap-3 justify-items-center">
            <MeeshyProgressRing progress={null} label={null} diameter={32} />
            <p className="text-body">{translate(interfaceLanguage, 'story.viewer.loading')}</p>
          </div>
        </div>
      ) : visitorRefused ? (
        <RefusedContentBackdrop />
      ) : refusalView === 'notice' ? (
        <RefusedContentNotice language={interfaceLanguage} onBack={closeViewer} />
      ) : notFound ? (
        <StoryUnavailable
          language={interfaceLanguage}
          online={online}
          onRetry={() => void (visitor ? fallback.refetch() : feed.refetch())}
          retrying={visitor ? fallback.isFetching : feed.isFetching}
        />
      ) : group !== undefined && identity !== null && currentStory !== undefined && playablePosition !== null && playablePosition !== 'close' ? (
        <div
          ref={sceneRef}
          className="relative flex flex-1 flex-col overflow-clip select-none"
          /* `pan-y` : l'horizontale appartient au cube, jamais au navigateur. */
          style={{ ...CUBE_FACE_STYLE, touchAction: 'pan-y' }}
          data-story-scene={currentStory.id}
          data-story-paused={paused ? 'true' : undefined}
          data-story-hold={hold}
          data-story-fullscreen={fullscreen ? 'true' : undefined}
          onPointerDown={gestures.onPointerDown}
          onPointerUp={gestures.onPointerUp}
          onPointerMove={gestures.onPointerMove}
          onPointerCancel={gestures.onPointerCancel}
          onPointerLeave={gestures.onPointerLeave}
        >
          <span
            ref={observeSafeTop}
            aria-hidden="true"
            className="pointer-events-none absolute start-0 top-0 block w-px"
            style={{ height: 'var(--safe-top, 0px)' }}
          />
          <div data-story-scene-yield="" ref={openingRef} className="absolute inset-0" {...scene} style={sceneStyle}>
          {sceneDocument !== null ? (
            <Suspense fallback={null}>
              <StorySceneLayer
                key={currentStory.id}
                story={playedScene?.carrierStory ?? currentStory}
                document={sceneDocument}
                sceneIndex={0}
                preferredLanguages={language.prism}
                framing={readerCardFraming({
                  viewport: sceneSize,
                  safeTop: safeTopSize.height,
                  presentation: storyReaderPresentation(readerSession),
                })}
                playing={!paused && !scrub.scrubbing}
                muted={storySoundMuted}
                onClock={scrub.onClock}
                durationSeconds={dureeMs / 1000}
                onReady={() => setReadyStoryId(currentStory.id)}
                onDurationKnown={(ms) => reportMediaDuration(currentStory.id, ms)}
                onPlaybackBlocked={muteBlockedPlayback}
                onPlaybackProgressing={(progressing) => noteProgressing(currentStory.id, progressing)}
                onSoundAvailability={(available) =>
                  setSoundAvailability((current) =>
                    current !== null && current.storyId === currentStory.id && current.available === available
                      ? current
                      : { storyId: currentStory.id, available },
                  )
                }
              />
            </Suspense>
          ) : (
            <StoryMediaLayer
              storyId={currentStory.id}
              mediaSrc={mediaSrc}
              mimeType={media?.mimeType}
              showsMedia={showsImage}
              hasMedia={hasMedia}
              background={sceneBackground(storyEffectsBackgroundOf(currentStory.storyEffects))}
              caption={resolvedContent}
              trackingLinks={trackingLinks}
              onReady={() => setReadyStoryId(currentStory.id)}
              onDurationKnown={(ms) => reportMediaDuration(currentStory.id, ms)}
              playing={!paused && !scrub.scrubbing}
              onPlaybackProgressing={(progressing) => noteProgressing(currentStory.id, progressing)}
              onFailed={() => {
                setMediaFailed(true);
                setReadyStoryId(currentStory.id);
              }}
            />
          )}
          <PlaybackStallIndicator stalled={stalled && !paused} language={interfaceLanguage} />
          </div>

          {fullscreen ? <StoryFullscreenExit language={interfaceLanguage} onExit={leaveFullscreen} /> : null}
          <StoryTopBar
            authorId={group.authorId}
            identity={identity}
            hidden={chromeYielded}
            language={interfaceLanguage}
            onClose={dismissByUser}
            onSave={ownerSave}
            onCompose={onCompose}
            onShare={rail.shown && rail.handlers.forward !== undefined ? undefined : storySend.handlers.forward}
            onImager={rail.shown && rail.handlers.imager !== undefined ? undefined : ownerRail.imager}
            onToggleComments={commentSettings.onToggle}
            commentsDisabled={commentSettings.disabled}
            onRemove={removal.onRemove}
            onMakePrivate={removal.onMakePrivate}
            fullscreen={fullscreen}
            onToggleFullscreen={fullscreen ? leaveFullscreen : enterFullscreen}
            ownStory={group.isMine}
            onReport={acts.onReport}
            onDelete={acts.onDelete}
            onOptionsOpenChange={setOptionsOpen}
            /* LE CRÉDIT DU SON (#9678, vue `2f`) — lu sur la scène QUI JOUE : celle
               de la source pour une story repartagée sans effets propres. */
            soundDocument={sceneDocument}
            soundControl={soundControl}
            /* LA PASTILLE DU PRISME (D-99, #7114) — entre l'heure et la croix,
               comme le fil et les commentaires. */
            prism={
              languageIndicator === null ? undefined : (
                <StoryPrismToggle
                  servedLanguage={languageIndicator.servedLanguage}
                  originalLanguage={languageIndicator.originalLanguage}
                  originalShown={language.choice.kind === 'original'}
                  language={interfaceLanguage}
                  onToggle={language.toggleOriginal}
                />
              )
            }
            progress={
              <ProgressBars
                group={group}
                index={playablePosition.storyIndex}
                slideKey={currentStory.id}
                durationSeconds={dureeMs / 1000}
                language={interfaceLanguage}
                painterRef={painterRef}
                onScrubStart={scrub.onScrubStart}
                onScrub={scrub.onScrub}
                onScrubEnd={scrub.onScrubEnd}
              />
            }
          />

          {/* LA BARRE BASSE — légende, rail, « Répondre… » : le MÊME pied que le
              réel et le média de conversation (#8879). Le rail partage la rangée
              de la légende, qui ne passe donc jamais dessous. Le rail ne DÉCIDE
              rien : `rail.frozen.plan` est la loi figée à l'entrée, `rail.handlers`
              dit ce que le web sait FAIRE, et il ne peint que l'intersection
              (loi 4). La capsule n'existe que si la loi offre la réponse
              (`showsReply` : la story d'autrui, jamais la sienne). */}
          <StoryBottomBar
            hidden={chromeYields({ sheetOpen })}
            held={chromeHeld}
            language={interfaceLanguage}
            showsCaption={hasMedia}
            content={resolvedContent}
            mediaCaption={resolvedMediaCaption}
            storyId={currentStory.id}
            trackingLinks={trackingLinks}
            captionExpanded={captionExpanded}
            onCaptionExpandedChange={(expanded) => setCaptionUnfoldedFor(expanded ? currentStory.id : null)}
            onReply={
              rail.frozen !== null && rail.frozen.storyId === currentStory.id && rail.frozen.plan.showsReply
                ? visitor
                  ? invitation.ask
                  : openComments
                : undefined
            }
            rail={
              rail.shown && rail.frozen !== null ? (
                <StoryActionRail
                  plan={rail.frozen.plan}
                  {...(identity.avatarColor === undefined ? {} : { accent: identity.avatarColor })}
                  language={interfaceLanguage}
                  handlers={rail.handlers}
                  counts={{
                    react: currentStory.reactionCount,
                    bookmark: currentStory.bookmarkCount,
                    comments: currentStory.commentCount,
                    views: currentStory.viewCount,
                  }}
                  pressed={{
                    sound: storySoundMuted,
                    bookmark: currentStory.isBookmarkedByMe === true,
                    react: hasReactedToStory(currentStory, STORY_DEFAULT_REACTION),
                    translations: language.barOpen,
                  }}
                  badges={{ translations: language.badgeCode }}
                  /* LA BARRE RAPIDE DES LANGUES (#7114), ancrée au bouton
                     « Traductions » (`Sidebar.swift:862-903`), chargée À LA
                     DEMANDE (D-54 — hors du chunk `story_reader`) ;
                     `ViewerActionRail` garde l'identité DOM du bouton quand
                     elle apparaît, et le focus lui revient à la fermeture
                     (`use-story-language.ts`). */
                  {...(languageBar.value !== null
                    ? {
                        anchored: {
                          action: 'translations' as const,
                          node: (
                            <PublicationLanguageBarLazy
                              languages={language.available}
                              active={language.choice.kind === 'original' ? 'original' : (language.prism[0] ?? null)}
                              language={interfaceLanguage}
                              onSelect={language.choose}
                              onClose={language.closeBar}
                              leaving={languageBar.leaving}
                            />
                          ),
                        },
                      }
                    : {})}
                  participated={storyRailParticipated({
                    marks: participationMarks,
                    reacted: (currentStory.currentUserReactions?.length ?? 0) > 0,
                  })}
                  saving={ownerRail.saving}
                  onCancelSave={ownerRail.cancelSave}
                  /* LE RAIL SE RETIRE DEVANT LA FEUILLE — mesuré à la capture :
                     les boutons se peignaient PAR-DESSUS la liste de
                     commentaires, et « Commentaires » recouvrait le bouton
                     d'envoi du composeur. Masqué, jamais démonté : il refarait
                     sa mise en page à la fermeture.

                     **ÉCART ASSUMÉ AVEC iOS** : iOS ne cède PAS la place, son
                     overlay de commentaires est une liste FLOTTANTE
                     transparente rendue SOUS les contrôles
                     (`StoryViewerView+Canvas.swift:1640-1645`) ; la nôtre est
                     une feuille OPAQUE de 68 % qui occupe la place du rail.
                     Deux contrôles superposés ne sont qu'un seul contrôle pour
                     le doigt : c'est la géométrie du web qui impose le retrait. */
                  hidden={chromeYielded}
                />
              ) : null
            }
          />

          <CommentsSheetPortal host={commentsHost} presentation="stage" risesWithComposer {...(currentStory === undefined ? {} : { story: currentStory })} />
          <PublicationViewersSheetPortal host={ownerRail.viewers} viewCount={currentStory?.viewCount} anonymousViewCount={currentStory?.anonymousViewCount} />
          <StoryCubeShade />
        </div>
      ) : null}
      {/* LES AUTEURS VOISINS (#11198) — masqués au repos, tournés image par image par `cube`. */}
      <StoryCubeFace side="left" neighbour={cube.sides.left} faceRef={cube.sideRef('left')} />
      <StoryCubeFace side="right" neighbour={cube.sides.right} faceRef={cube.sideRef('right')} />
      {invitation.dialog}
      {removal.sheet}
      {acts.sheet}
      {storyRepost.sheet}
      {objectZoom.object !== null && currentStory !== undefined ? (
        <Suspense fallback={null}>
          <ReaderLoupe
            object={objectZoom.object}
            story={playedScene?.carrierStory ?? currentStory}
            language={interfaceLanguage}
            muted={storySoundMuted}
            onClose={objectZoom.close}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
