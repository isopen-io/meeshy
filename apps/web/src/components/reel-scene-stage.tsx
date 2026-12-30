import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { BackgroundTrackAudio } from './background-track-audio';
import { CoveredFocusRing } from './covered-focus-ring';
import { Glyph } from './glyph';
import { PlaybackStallIndicator } from './playback-stall-indicator';
import { ReelPoster } from './reel-poster';
import type { SceneClockHandle } from './scene-clock';
import { SceneScrubBar, type SceneScrubPainter } from './scene-scrub-bar';
import { VIEWER_GLASS } from './viewer-chrome';
import { apiDeps } from '@/lib/api/deps';
import type { MySoundsDeps } from '@/lib/api/my-sounds';
import { electBackgroundTrack, sceneLibrarySound } from '@/lib/canvas/background-sound';
import type { ProtectedMediaDeps, ProtectedMediaUnavailableReason } from '@/lib/api/protected-media';
import { fitScene, SCENE_RATIO } from '@/lib/canvas/fit';
import { sceneHasOpenings } from '@/lib/canvas/scene-openings';
import { sceneDurationSeconds } from '@/lib/canvas/timeline';
import { useLibraryTrack } from '@/lib/canvas/use-library-sound';
import type { FeedCardScene } from '@/lib/feed/card-model';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { reelSceneDuration, reelSceneProgress, reelScenePlays } from '@/lib/reels/scene';
import type { ReelPageMode } from '@/lib/reels/thread';
import { useElementSize } from '@/lib/view/use-element-size';

/** Le moteur PARTAGÉ (D-79), chargé À LA DEMANDE — même motif que
 * `story-scene-layer.tsx` et `viewer-scene-page.tsx` : chaque hôte de
 * `ScenePlayer` le charge lui-même plutôt que d'hériter du chunk d'un autre. */
const ScenePlayer = lazy(() => import('./scene-player'));

/**
 * `ReelSceneStage` (#6903) — UN RÉEL COMPOSÉ SE REJOUE COMME SA SCÈNE : la
 * scène plein cadre (9:16 figé, D-80), en BOUCLE, AVEC son son de fond.
 * Miroir de `ReelSceneView` (`ReelsPlayerView+Scene.swift:63-104`) : la
 * scène 0 SEULE (§ 9 Q10), toujours par le même moteur que le fil et la
 * story (`ScenePlayer`, mode `reel` — `lib/canvas/config.ts`).
 *
 * **La lecture est une DÉRIVATION PURE** (`reelScenePlays`,
 * `lib/reels/scene.ts`), jamais le coordinateur de médias (§ 9 Q4 de la
 * spécification) : `active ∧ ¬paused ∧ ¬documentHidden`. Un tap met en
 * pause et la reprend ; quitter la page (mode ≠ `active`) OUBLIE la pause
 * (miroir `ReelsPlayerView+Scene.swift:111-115`).
 *
 * **Le son de fond a UN site** (`BackgroundTrackAudio`,
 * `components/background-track-audio.tsx`) : monté seulement en `active`
 * (`near` monte le player en pause, SANS piste — § 9 Q9, ≤ 3 lecteurs
 * comptés par le gate) et REMONTÉ à chaque tour de boucle (`onLoop` ⇒
 * `pass` incrémenté, dans sa `key`) pour repartir de `startOffsetMs`.
 *
 * **La progression est ÉCRITE sur une ref** (`writeProgress`), jamais un
 * `setState` par trame — Zero Unnecessary Re-render, miroir `ReelSceneClock`
 * observé par la SEULE barre. Sans durée connue (`duration === null`),
 * AUCUNE barre : un contrôle qui ne bougerait jamais est un contrôle qui
 * ment (loi 4).
 *
 * **La scène se PARCOURT au doigt** (#7879, renverse « la scène se rejoue,
 * elle ne se parcourt pas ») : la barre est un slider (`SceneScrubBar`). Le
 * doigt posé SUSPEND la lecture (`scrubbing`, distinct de la pause du tap :
 * relâcher ne défait jamais une pause choisie), chaque mouvement redessine la
 * scène par l'horloge du moteur (`onClock` → `seek`) et recale la piste de
 * fond ; relâcher reprend DEPUIS le temps pointé.
 *
 * **DEUX cadres, et il faut les distinguer** (revue-correction #6903) : la
 * BOÎTE (`[data-reel-scene-stage]`) est la scène ajustée 9:16, qui laisse des
 * bandes noires sur un écran plus long ; le CADRE (`[data-reel-scene]`) est
 * la page. Le moteur et la piste vivent dans la BOÎTE ; le tap de pause et la
 * barre de progression vivent sur le CADRE — comme le réel VIDÉO du même
 * écran (`ReelPlayable`, `reel-page.tsx`) et comme iOS
 * (`ReelsPlayerView.swift:656-664, 891-894`). Les y remettre rendrait une
 * bande noire inerte et pousserait la barre contre la rangée auteur.
 */
export type ReelSceneStageProps = {
  readonly scene: FeedCardScene;
  readonly mode: ReelPageMode;
  readonly soundOn: boolean;
  readonly accent: string;
  readonly language: InterfaceLanguage;
  readonly preferredLanguages: readonly string[];
  readonly poster?: string;
  /** Un `play()` sonore refusé par la politique de lecture automatique — le
   * moteur ET la piste de fond y remontent, l'écran repasse `soundOn=false`. */
  readonly onSoundBlocked: () => void;
  /** LA PISTE ÉLUE NE SERA JAMAIS SERVIE (#7015, seconde revue) — remonté à
   * `ReelPage`, qui décide s'il RESTE un son à couper. Sans ce relais, le
   * rail son reste monté au-dessus d'une scène sans `<audio>` : un contrôle
   * INERTE (loi 4), le défaut même que `playable` prétend écarter. */
  readonly onSoundUnavailable?: (reason: ProtectedMediaUnavailableReason) => void;
  /** Injectable pour les témoins UNIQUEMENT — la production prend les
   * dépendances de `BackgroundTrackAudio`. */
  readonly mediaDeps?: ProtectedMediaDeps;
  /** Le transport de `GET /sounds/:id` (son de bibliothèque) — injectable pour les témoins. */
  readonly soundDeps?: MySoundsDeps;
  /** Le son de bibliothèque a-t-il une adresse ? Son bouton n'existe qu'à partir de là. Stable, à la charge de l'hôte. */
  readonly onLibrarySound?: (addressed: boolean) => void;
  /** Retenu sous la feuille de commentaires (#11307) : la scène s'arrête,
   * et reprend à sa fermeture — la pause du lecteur, elle, reste la sienne. */
  readonly held?: boolean;
};

function documentHiddenNow(): boolean {
  return typeof document !== 'undefined' && document.hidden;
}

export default function ReelSceneStage({
  scene,
  mode,
  soundOn,
  accent,
  language,
  preferredLanguages,
  poster,
  onSoundBlocked,
  onSoundUnavailable,
  mediaDeps,
  soundDeps = apiDeps,
  onLibrarySound,
  held = false,
}: ReelSceneStageProps) {
  // `far` ne charge ni le moteur ni la piste — même discipline que
  // `reel-page.tsx` avant de monter ce chunk, et défense en profondeur pour
  // un hôte qui ferait transiter cette instance jusqu'à `far` sans démonter.
  const [observeOuter, outer] = useElementSize();
  const [paused, setPaused] = useState(false);
  const [hidden, setHidden] = useState(documentHiddenNow);
  const [knownMaxMs, setKnownMaxMs] = useState<number | null>(null);
  const [pass, setPass] = useState(0);
  const [scrubbing, setScrubbing] = useState(false);
  const [stalled, setStalled] = useState(false);
  /** La poignée de l'horloge du moteur — reçue UNE fois (`onClock`), remise
   * aussi à la piste de fond pour qu'elle suive le temps pointé. */
  const [clock, setClock] = useState<SceneClockHandle | null>(null);
  const painterRef = useRef<SceneScrubPainter | null>(null);
  /** LE SON DE FOND PEUT ÊTRE DÉFINITIVEMENT INDISPONIBLE (revue-correction
   * #7015, défaut 2) — même dégradation dessinée que `story-scene-layer.tsx`,
   * pour la MÊME piste résolue par le MÊME `BackgroundTrackAudio`. */
  const [soundUnavailable, setSoundUnavailable] = useState<ProtectedMediaUnavailableReason | null>(null);
  /* Le son de BIBLIOTHÈQUE du document se lit comme dans une story (#6924) ; `far` ne demande rien. */
  const far = mode === 'far';
  const librarySound = useMemo(() => (far ? null : sceneLibrarySound({ document: scene.document, sceneIndex: 0 })), [far, scene.document]);
  const library = useLibraryTrack(librarySound, soundDeps);
  const track = electBackgroundTrack({ document: scene.document, sceneIndex: 0, carrier: scene.carrier }) ?? library.track;
  const unavailable = soundUnavailable ?? library.reason;

  // Quitter la page OUBLIE la pause (miroir `ReelsPlayerView+Scene.swift:111-115`) :
  // un retour ultérieur en `active` rejoue SANS tap.
  useEffect(() => {
    if (mode !== 'active') {
      setPaused(false);
      setScrubbing(false);
    }
  }, [mode]);

  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    setSoundUnavailable(null);
  }, [track?.src]);

  const addressed = library.track !== null;
  useEffect(() => {
    onLibrarySound?.(addressed);
    return () => onLibrarySound?.(false);
  }, [addressed, onLibrarySound]);
  useEffect(() => {
    if (library.reason !== null) onSoundUnavailable?.(library.reason);
  }, [library.reason]);

  const noteDuration = useCallback((ms: number) => {
    setKnownMaxMs((current) => (current === null || ms > current ? ms : current));
  }, []);

  if (far) return <ReelPoster src={poster} />;

  const scene0 = scene.document.scenes[0];
  const declared = scene0 !== undefined ? sceneDurationSeconds(scene0) : null;
  const duration = reelSceneDuration({ declared, knownMs: knownMaxMs === null ? [] : [knownMaxMs] });
  const playing = reelScenePlays({ active: mode === 'active', paused: paused || scrubbing || held, documentHidden: hidden });
  const muted = !soundOn;

  const box = fitScene({ viewport: outer, ratio: SCENE_RATIO });
  const placed = box.width > 0 && box.height > 0;

  const writeProgress = (t: number) => {
    if (duration === null) return;
    painterRef.current?.(reelSceneProgress({ elapsed: t, duration }));
  };

  /* Un lien posé s'ouvre au toucher (#25082) : la scène passe alors AU-DESSUS
     de la surface de pause et laisse passer tout le reste. */
  const opensLinks = mode === 'active' && scene0 !== undefined && sceneHasOpenings(scene0);
  const disc =
    !playing && !scrubbing ? (
      <span aria-hidden="true" data-reel-play-disc {...VIEWER_GLASS.attributes} className={`${VIEWER_GLASS.className} grid size-18 place-items-center rounded-full`}>
        <Glyph name="fillPlay" size={34} className="text-on-media" />
      </span>
    ) : null;
  /* LE TAP COUVRE LA PAGE, jamais la seule boîte 9:16
     (revue-correction #6903) : une scène 9:16 ajustée dans un écran plus
     long laisse des BANDES (mesuré : 75 px en haut et en bas d'un
     390×844), et un tap y restait sans effet — alors que le réel VIDÉO
     du même écran prend la page entière (`ReelPlayable`,
     `reel-page.tsx`, `inset-0` de l'`<article>`) et qu'iOS met en pause
     au tap de CONTENU (`ReelsPlayerView.swift:891-894`). Même geste,
     même effet, partout sur l'écran. */
  const surface = (
    <button
      type="button"
      data-reel-surface
      aria-label={translate(language, playing ? 'reels.pause' : 'reels.play')}
      onClick={() => setPaused((p) => !p)}
      className="peer absolute inset-0 grid place-items-center focus-visible:outline-2 focus-visible:-outline-offset-4"
      style={{ outlineColor: 'var(--color-on-media)', WebkitTapHighlightColor: 'transparent' }}
    >
      {opensLinks ? null : disc}
    </button>
  );

  return (
    <div
      ref={observeOuter}
      data-reel-scene
      data-reel-scene-playing={playing ? 'true' : 'false'}
      className="absolute inset-0"
      {...(unavailable !== null ? { 'data-scene-sound-unavailable': unavailable } : {})}
    >
      {opensLinks ? surface : null}
      <div
        data-reel-scene-stage
        className={`absolute overflow-hidden bg-media-backdrop ${opensLinks ? 'pointer-events-none' : ''}`}
        style={placed ? { left: box.offsetX, top: box.offsetY, width: box.width, height: box.height } : { inset: 0 }}
      >
        <Suspense fallback={<ReelPoster src={poster} />}>
          <ScenePlayer
            document={scene.document}
            sceneIndex={0}
            mode="reel"
            playing={playing}
            muted={muted}
            carrier={scene.carrier}
            preferredLanguages={preferredLanguages}
            accentColor={accent}
            {...(duration !== null ? { fallbackDurationSeconds: duration } : {})}
            onDurationKnown={noteDuration}
            onPlaybackBlocked={onSoundBlocked}
            onTime={writeProgress}
            onLoop={() => setPass((p) => p + 1)}
            onClock={setClock}
            onPlaybackProgressing={(progressing) => setStalled(!progressing)}
            reach={mode === 'active' ? 'open' : 'none'}
          />
        </Suspense>
        {mode === 'active' && track !== null ? (
          <BackgroundTrackAudio
            key={`${scene.carrier.postId}:${track.src}:${pass}`}
            track={track}
            playing={playing}
            muted={muted}
            onDurationKnown={noteDuration}
            onPlaybackBlocked={onSoundBlocked}
            clock={clock}
            {...(duration !== null ? { slideDurationMs: duration * 1000 } : {})}
            onUnavailable={(reason) => {
              setSoundUnavailable(reason);
              onSoundUnavailable?.(reason);
            }}
            {...(mediaDeps !== undefined ? { mediaDeps } : {})}
          />
        ) : null}
      </div>
      {opensLinks ? (
        <>
          <div className="pointer-events-none absolute inset-0 grid place-items-center">{disc}</div>
          <CoveredFocusRing />
        </>
      ) : (
        surface
      )}
      {/* LA BARRE VIT EN BAS DE PAGE, pas en bas de la boîte de scène
          (revue-correction #6903) : iOS la pose à la place de `ReelScrubBar`,
          sous la rangée auteur et le rail (`ReelsPlayerView.swift:656-664`),
          et le réel VIDÉO du web l'y pose déjà (`ReelPlayable`). Dans la
          boîte, elle atterrissait à 76 px du bas, contre la rangée auteur —
          deux réels du même écran, deux places. `z-index: 10`
          (`scene-scrub.css`) la fait passer au-dessus du VOILE BAS, qui
          l'effaçait (mesuré : `rgb(15,15,36)` contre `rgb(12,12,12)`) —
          même remède que `ReelPlayable`. Sa zone de frappe (44 px, #7879)
          reste SOUS l'identité et le rail, peints après elle : ils gardent
          leur geste. */}
      <PlaybackStallIndicator stalled={stalled && playing} language={language} />
      {duration !== null ? (
        <SceneScrubBar
          durationSeconds={duration}
          language={language}
          align="bottom"
          fill={accent}
          painterRef={painterRef}
          onScrubStart={() => setScrubbing(true)}
          onScrub={(seconds) => clock?.seek(seconds)}
          onScrubEnd={(seconds) => {
            clock?.seek(seconds);
            setScrubbing(false);
          }}
          className="inset-x-0 bottom-0"
          fillAttributes={{ 'data-reel-progress': '' }}
        />
      ) : null}
    </div>
  );
}
