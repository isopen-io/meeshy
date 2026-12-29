import { lazy, Suspense, type ComponentProps, type CSSProperties, type RefObject } from 'react';

import { GlyphSvg } from '@/components/glyph';
import { MeeshyGlassButton } from '@/components/kit/meeshy-glass-button';
import { COMPOSER_GLYPHS } from '@/components/glyphs-composer';
import { MEDIA_TRANSPORT_GLYPHS } from '@/components/glyphs-media-transport';
import type { SceneClockHandle } from '@/components/scene-clock';
import { backgroundCss } from '@/lib/canvas/background';
import type { SceneCarrier } from '@/lib/canvas/carrier';
import type { CanvasDocument } from '@/lib/canvas/document';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { entityImageAspect, type EntityImageFormat } from '@/lib/profile/entity-image-format';
import { keyboardPlacement } from '@/lib/profile/entity-image-placement';
import { keyboardPose } from '@/lib/stories/studio-grip';
import { STORY_PLAIN_BACKGROUND } from '@/lib/stories/story-document';
import type { QuickCaptureHintLine } from '@/lib/stories/studio-quick-capture';
import { StudioStageGestures, type StudioStageCapture, type StudioStageObject } from '@/routes/story-compose-stage';
import { ViewfinderMark } from '@/routes/story-compose-scene-marks';
import { StudioTextInput } from '@/routes/story-compose-text-input';
import type { StudioPlacement } from '@/routes/use-entity-image-placement';
import { ComposerContentCard } from '@/components/composer-content-card';

const ScenePlayer = lazy(() => import('@/components/scene-player'));

export type StudioSceneCapture = StudioStageCapture & {
  readonly hintLines: readonly QuickCaptureHintLine[];
  /** La voie du CLAVIER et du lecteur d'écran — un lecteur d'écran ne tient
   * pas un doigt : sans elle, la vidéo serait offerte à la main seule. */
  readonly onPhoto: (() => void) | null;
  readonly onFilm: () => void;
};

/**
 * **UNE SCÈNE VIDE QUI DONNE ENVIE** (#8654 puis #8672, jumelle de #8671) —
 * un titre (« Ceci est votre scène »), une invitation à y poser texte,
 * dessin, image ou vidéo, puis les gestes en PLUS GRAND qu'une légende, UN
 * PAR LIGNE, chacun précédé de son icône : l'appareil photo devant
 * « Toucher : photo », la caméra vidéo devant « Maintenir : filmer » (un
 * réel n'a que la seconde). Aucun pictogramme au-dessus du titre (retour
 * porteur 2026-09-29 : « soit rien, soit une scène »). Le bloc ne
 * se touche pas : c'est la scène entière qui répond (`StudioStageGestures`).
 * Titre et invitation se lisent au lecteur d'écran ; les gestes, qu'un doigt
 * seul accomplit, y sont portés par les deux boutons invisibles.
 */
function StudioQuickCaptureHint({ lang, capture }: { readonly lang: InterfaceLanguage; readonly capture: StudioSceneCapture }) {
  return (
    <>
      <div
        data-story-empty-scene
        // Au-dessus du (+) de scène qui flotte sur le coin bas de la carte ;
        // la carte vide est TOUJOURS sombre (`STORY_PLAIN_BACKGROUND`) : les
        // gris sont fixes, jamais ceux du schéma. Les tailles suivent la
        // LARGEUR de la carte (`cqw`) : sur un petit écran, le bloc tient sous
        // l'invite d'écriture centrale, sans jamais descendre sous la légende
        // d'avant (14 px) pour les gestes. Sur une carte de moins de 16rem
        // (écran de 320 px), l'invitation n'est plus que LUE : peinte, elle
        // montait sur l'invite d'écriture (#25468). `--studio-invite-room`
        // vaut 1px sur une carte assez large, 0 sinon — une bascule sans
        // feuille de style, donc sans octet avant le premier pixel.
        className="pointer-events-none absolute inset-x-4 flex flex-col items-center text-center leading-snug"
        style={{ color: 'color-mix(in srgb, var(--ios-neutral-400) 95%, transparent)', zIndex: 2, bottom: 'clamp(24px, 15.2cqw, 56px)', '--studio-invite-room': 'clamp(0px, calc((100cqw - 16rem) * 1000), 1px)' } as CSSProperties}
      >
        <p data-story-empty-scene-title className="font-bold" style={{ color: 'color-mix(in srgb, color-mix(in srgb, var(--color-on-media) 88%, var(--ios-neutral-400)) 92%, transparent)', fontSize: 'clamp(16px, 5.9cqw, 22px)' }}>
          {translate(lang, 'story.studio.scene.empty.title')}
        </p>
        <p
          data-story-empty-scene-invite
          className="text-balance"
          style={{ fontSize: 'clamp(12px, 4cqw, 15px)', marginTop: 'calc(var(--studio-invite-room) * 6)', maxHeight: 'calc(var(--studio-invite-room) * 1000)', overflow: 'hidden' }}
        >
          {translate(lang, 'story.studio.scene.empty.invite')}
        </p>
        <div
          aria-hidden="true"
          data-story-quick-capture-hint
          className="flex flex-col items-center gap-1 font-semibold"
          style={{ marginTop: 14, color: 'color-mix(in srgb, color-mix(in srgb, var(--color-on-media) 54%, var(--ios-neutral-400)) 95%, transparent)', fontSize: 'clamp(14px, 4.6cqw, 17px)' }}
        >
          {capture.hintLines.map((line) => (
            <p key={line.key} data-story-quick-capture-line={line.glyph} className="flex items-center gap-2">
              {line.glyph === 'viewfinder' ? (
                <ViewfinderMark size={20} />
              ) : (
                <GlyphSvg glyph={line.glyph === 'camera' ? COMPOSER_GLYPHS.camera : COMPOSER_GLYPHS.videoCamera} size={20} />
              )}
              {translate(lang, line.key)}
            </p>
          ))}
        </div>
      </div>
      {capture.onPhoto !== null ? (
        <button type="button" className="sr-only" data-story-quick-capture="photo" onClick={capture.onPhoto}>
          {translate(lang, 'story.studio.camera.quick.photo')}
        </button>
      ) : null}
      <button type="button" className="sr-only" data-story-quick-capture="video" onClick={capture.onFilm}>
        {translate(lang, 'story.studio.camera.quick.video')}
      </button>
    </>
  );
}

/** **LE ROND DE L'AVATAR** (#17256, jumelle d'`EntityImageRoundVeil` iOS) —
 * ce qui tombe hors du cercle est voilé : on cadre son visage comme les autres
 * le verront. Il ne se touche pas ; les gestes passent dessous. */
function EntityImageRoundVeil() {
  return (
    <span
      data-entity-image-veil="round"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 block rounded-full"
      style={{ zIndex: 1, border: '1.5px solid var(--color-on-media-2)', boxShadow: '0 0 0 100vmax color-mix(in srgb, var(--color-media-backdrop) 55%, transparent)' }}
    />
  );
}

/**
 * **LA SCÈNE DU STUDIO** — la carte 9:16 et tout ce qui s'y TOUCHE : l'aperçu
 * par le moteur partagé, le son de fond, la saisie du texte, le calque des
 * gestes et la voie du clavier. Extraite de `story-compose.tsx` (#8515,
 * budget de taille) : l'écran décide, la scène peint et remonte les gestes.
 *
 * LE PLATEAU EN LECTURE SEULE PENDANT L'ENVOI (#7707) — le plan publié lit le
 * brouillon tel qu'il était au premier clic sur Publier : un geste après coup
 * ne changerait plus rien à ce qui part (`StoryViewModel+Publication.swift:549`).
 */
export function StudioScene({
  lang,
  stageRef,
  pageId,
  locked,
  preview,
  sound,
  timeline,
  writing,
  objects,
  capture = null,
  format,
  placement,
  writtenText,
}: {
  readonly lang: InterfaceLanguage;
  readonly stageRef: RefObject<HTMLDivElement | null>;
  readonly pageId: string;
  readonly locked: boolean;
  readonly preview: {
    readonly document: CanvasDocument | null;
    readonly carrier: SceneCarrier;
    readonly preferredLanguages: readonly string[];
    readonly onContentReady: () => void;
    readonly onClock: (clock: SceneClockHandle | null) => void;
  };
  readonly sound: {
    readonly src: string | null;
    readonly muted: boolean;
    readonly audioRef: RefObject<HTMLAudioElement | null>;
    readonly onToggle: () => void;
  };
  /** La frise ouverte : la scène se règle dans le TEMPS — ni saisie ni geste. */
  readonly timeline: { readonly open: boolean; readonly playing: boolean; readonly onEnded: () => void };
  /** La saisie — `null` quand la scène n'invite à écrire aucun texte. */
  readonly writing: ComponentProps<typeof StudioTextInput> | null;
  readonly objects: {
    readonly items: readonly StudioStageObject[];
    readonly nameOf: (id: string) => string;
    /** Le DOUBLE TOUCHER — un lien et une mention y changent de forme
     * (#26804, #26805) ; « Modifier », lui, ouvre toujours. */
    readonly onDoubleTap: (id: string) => void;
  } & Omit<ComponentProps<typeof StudioStageGestures>, 'stageRef' | 'objects' | 'locked' | 'capture'>;
  /** LA CAPTURE RAPIDE (#8654) — `null` dès que la scène porte quelque chose. */
  readonly capture?: StudioSceneCapture | null;
  /** UNE IMAGE D'IDENTITÉ (#17256) — la carte prend ses proportions. */
  readonly format?: EntityImageFormat;
  /** ON PLACE SA PHOTO DANS LE CADRE (#17266) — doigt, souris et clavier. */
  readonly placement?: StudioPlacement | undefined;
  /** Le texte écrit sur la scène : un lien de contenu Meeshy y montre sa carte, pendant la saisie (#21307). */
  readonly writtenText?: string;
}) {
  const ratio = format === undefined ? 9 / 16 : entityImageAspect(format);
  return (
    <div className="absolute inset-0 grid place-items-center px-2.5 py-0.5" style={{ containerType: 'size' }}>
      <div
        data-scene-stage
        data-story-studio-current-page={pageId}
        {...(format === undefined ? {} : { 'data-scene-format': format })}
        ref={stageRef}
        role="group"
        aria-label={translate(lang, 'story.studio.stage')}
        className="relative overflow-hidden"
        style={{
          width: `min(100cqw, 100cqh * ${ratio})`,
          height: `min(100cqh, 100cqw / ${ratio})`,
          aspectRatio: `${ratio}`,
          containerType: 'inline-size',
          borderRadius: 22,
          backgroundColor: backgroundCss(STORY_PLAIN_BACKGROUND, 'var(--color-ios-card)'),
        }}
        inert={locked}
      >
        {preview.document !== null ? (
          <Suspense fallback={null}>
            <ScenePlayer
              document={preview.document}
              sceneIndex={0}
              mode="preview"
              playing
              carrier={preview.carrier}
              preferredLanguages={preview.preferredLanguages}
              muted={sound.muted}
              onContentReady={preview.onContentReady}
              // L'horloge est remise DÈS le montage, frise fermée : le moteur ne
              // la rappelle qu'à son changement, et une frise ouverte après
              // coup n'aurait jamais reçu la sienne (tête immobile).
              onClock={preview.onClock}
              // LA FRISE (maquette) : lecture en BOUCLE, objets hors de leur
              // fenêtre CACHÉS en lecture et en FANTÔME (.25) à l'arrêt ;
              // frise fermée, la scène se règle dans l'espace : tout se voit.
              {...(timeline.open && timeline.playing ? {} : { ghostOutsideWindow: timeline.open ? 0.25 : 1 })}
              {...(timeline.open ? { playing: timeline.playing, onEnded: timeline.onEnded } : {})}
            />
          </Suspense>
        ) : null}
        {sound.src !== null && sound.src !== '' ? (
          <>
            {/* eslint-disable-next-line jsx-a11y/media-has-caption -- son de fond décoratif, aucun sous-titre à porter ici (P1) */}
            <audio ref={sound.audioRef} data-story-studio-sound src={sound.src} loop muted={sound.muted} />
            <MeeshyGlassButton
              label={translate(lang, sound.muted ? 'story.studio.sound.unmute' : 'story.studio.sound.mute')}
              glyph={<GlyphSvg glyph={sound.muted ? MEDIA_TRANSPORT_GLYPHS.speakerSlash : MEDIA_TRANSPORT_GLYPHS.speakerHigh} size={20} />}
              onPress={sound.onToggle}
              size={44}
              tone="deep"
              activation={{ toggle: !sound.muted }}
              className="btn-press absolute start-2 bottom-2 z-[3]"
              data={{ 'data-story-studio-sound-toggle': '' }}
            />
          </>
        ) : null}
        {format === 'avatar' ? <EntityImageRoundVeil /> : null}
        {timeline.open || writing === null ? null : <StudioTextInput {...writing} />}
        {/* LA CARTE DU LIEN ÉCRIT (#21307) — dès qu'un lien de contenu est tapé ou collé sur la scène. */}
        {timeline.open || writtenText === undefined ? null : (
          <div data-studio-content-card className="pointer-events-auto absolute inset-x-0 bottom-14 flex justify-center" style={{ zIndex: 4 }}>
            <ComposerContentCard text={writtenText} />
          </div>
        )}
        {/* LA SÉLECTION SILENCIEUSE (lot 6) — toucher sélectionne sans
            entourer, glisser déplace, deux doigts pincent et tournent, appui
            long ouvre le menu, double-tap ouvre l'édition, toucher l'invite
            écrit (#8515). Frise ouverte, la scène se règle dans le temps. */}
        {timeline.open ? null : (
          <>
            <StudioStageGestures
              stageRef={stageRef}
              objects={objects.items}
              locked={locked}
              onSelect={objects.onSelect}
              onEdit={objects.onDoubleTap}
              onCommit={objects.onCommit}
              onMenu={objects.onMenu}
              onWrite={objects.onWrite}
              editing={objects.editing ?? null}
              capture={capture}
              {...(objects.onBackgroundMenu !== undefined ? { onBackgroundMenu: objects.onBackgroundMenu } : {})}
              placement={placement}
            />
            {/* La voie du CLAVIER du placement (#17266) : flèches et `+` / `−`. */}
            {placement !== undefined ? (
              <button
                type="button"
                className="sr-only"
                data-entity-image-placement
                aria-label={translate(lang, 'story.studio.placement.photo')}
                onKeyDown={(event) => {
                  const change = keyboardPlacement(event.key, event.shiftKey);
                  if (change === null) return;
                  event.preventDefault();
                  placement.nudge(change);
                }}
              />
            ) : null}
            {capture !== null ? <StudioQuickCaptureHint lang={lang} capture={capture} /> : null}
            {/* La voie du CLAVIER vers le menu du fond (#8716) — un clavier ne
                tient pas un doigt : le menu s'ouvre au centre de la carte. */}
            {objects.onBackgroundMenu !== undefined ? (
              <button
                type="button"
                className="sr-only"
                data-story-background-menu
                onClick={(event) => {
                  const box = event.currentTarget.parentElement?.getBoundingClientRect();
                  objects.onBackgroundMenu?.({ x: box === undefined ? 0 : box.left + box.width / 2, y: box === undefined ? 0 : box.top + box.height / 2 });
                }}
              >
                {translate(lang, 'story.studio.background.menu.title')}
              </button>
            ) : null}
            {/* La voie du CLAVIER et du lecteur d'écran : un bouton par objet. */}
            {objects.items.map((object) => (
              <button
                key={object.id}
                type="button"
                className="sr-only"
                data-story-object-edit={object.id}
                onClick={() => objects.onEdit(object.id)}
                // Tout ce que le doigt fait, le clavier le fait : flèches,
                // `+`/`−` et `[`/`]` déplacent, agrandissent et tournent.
                onKeyDown={(event) => {
                  const next = keyboardPose(object.pose, event.key, event.shiftKey);
                  if (next === null) return;
                  event.preventDefault();
                  objects.onCommit(object.id, next);
                }}
              >
                {translate(lang, 'story.studio.objects.edit', { name: objects.nameOf(object.id) })}
              </button>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
