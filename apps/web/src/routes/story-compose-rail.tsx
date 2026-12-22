import { useId, type ReactNode } from 'react';

import { Glyph } from '@/components/glyph';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { StudioDoor } from '@/lib/stories/studio-page';
import { chromeFade, STUDIO_ROUND_HOST, STUDIO_ROUND_HOST_STYLE, StudioRoundFace, StudioTile, TextMark } from '@/routes/story-compose-chrome';
import { useRiseRebound } from '@/routes/studio-rebound';
import { StudioDoorButton } from '@/routes/story-compose-parts';
import { useDoorHold } from '@/routes/use-door-hold';

/** LA PORTE « AJOUTER » (#23033) — ouverte, enfoncée ; son panneau vit dans le socle. */
export type StudioAddDoorState = {
  readonly open: boolean;
  readonly onToggle: () => void;
  /** LA CAMÉRA, PAR L'APPUI LONG (#10306) — la photothèque vit désormais dans
   * le panneau : c'est la porte qui la porte qui garde la seconde entrée. */
  readonly onCamera: () => void;
};

/**
 * **LE COULOIR GAUCHE** — ce qu'on POSE sur la scène (les portes), en disques
 * de verre SÉPARÉS, sans libellé (lot 6), dans l'ordre d'iOS
 * (`ComposerRailDoor.canonicalRail` : média, son, texte). Le TEXTE y vit
 * (#8516) : c'est une porte de niveau objet, qui se voit sur la scène
 * (`appearsOnCanvas`). Les objets déjà posés ne s'y listent plus : on les
 * touche sur la scène (sélection silencieuse, `story-compose-stage.tsx`).
 * VERROUILLÉ pendant l'envoi (#7707).
 *
 * **UNE PORTE « AJOUTER » AU LIEU DE DEUX PORTES DE FICHIER** (#23033) — hors
 * retouche, le fond et le calque ne s'ouvrent plus chacun sur le sélecteur du
 * système : la porte « Ajouter » ouvre le MÊME panneau que la barre de saisie,
 * et ce qu'on y choisit se pose (`studioAddPlan`). La retouche d'une image
 * garde ses deux portes : elle ne travaille qu'une image.
 */
export function StudioLeadingRail({
  lang,
  locked,
  onPlace,
  onAddText,
  add,
  sound = true,
  soundPosed = false,
  hidden = false,
  children,
}: {
  readonly lang: InterfaceLanguage;
  readonly locked: boolean;
  readonly onPlace: (door: StudioDoor, file: File) => void;
  /** « T+ » — pose un texte et ouvre sa saisie (#8515). */
  readonly onAddText: () => void;
  /** LA PORTE « AJOUTER » (#23033) — absente d'une retouche, qui garde ses
   * portes du fond et du calque. */
  readonly add?: StudioAddDoorState;
  /** La porte du SON — absente d'une retouche d'image (#8416). */
  readonly sound?: boolean;
  readonly soundPosed?: boolean;
  /** UN OUTIL OUVERT (#8654) — les portes et leurs (+) cèdent en fondu. */
  readonly hidden?: boolean;
  /** LES BOUTONS DE SCÈNE après la dernière porte (#8713) — l'éclair, puis le
   * Cadre (`studioLeadingSceneToggles`). */
  readonly children?: ReactNode;
}) {
  return (
    <div
      data-story-studio-rail="leading"
      {...chromeFade(!hidden)}
      className="absolute start-2.5 top-1/2 z-10 flex -translate-y-1/2 flex-col items-center gap-2 overflow-y-auto p-0.5"
      style={{ maxHeight: 'calc(100% - 1rem)' }}
    >
      {add !== undefined ? (
        <StudioAddDoor lang={lang} state={add} disabled={locked} />
      ) : (
        <>
          <StudioDoorButton
            door="visual"
            label={translate(lang, 'story.studio.background.add')}
            glyph="image"
            accept="image/*,video/*"
            onSelect={(file) => onPlace('visual', file)}
            disabled={locked}
          />
          <StudioDoorButton
            door="overlay"
            label={translate(lang, 'story.studio.overlay.add')}
            glyph="layer"
            accept="image/*,video/*"
            onSelect={(file) => onPlace('overlay', file)}
            disabled={locked}
          />
        </>
      )}
      {sound ? (
        <StudioDoorButton
          door="sound"
          label={translate(lang, 'story.studio.sound.add')}
          glyph="microphone"
          accept="audio/*,video/mp4"
          onSelect={(file) => onPlace('sound', file)}
          disabled={locked}
          posed={soundPosed ? translate(lang, 'story.studio.sound.posed') : null}
        />
      ) : null}
      <StudioTile label={translate(lang, 'story.studio.tile.text')} hint={translate(lang, 'story.studio.text.add')} probe="add-text" onPress={onAddText} disabled={locked}>
        <span className="relative">
          <TextMark size={20} />
          <Glyph name="plus" size={10} className="absolute -end-2 -top-1" />
        </span>
      </StudioTile>
      {children}
    </div>
  );
}

/**
 * LA PORTE « AJOUTER » — une tuile de verre, enfoncée tant que son panneau est
 * ouvert (le toucher encore le referme). Tenue, elle ouvre la caméra (#10306) ;
 * le clic qui suit la levée est avalé, le clavier l'atteint par Maj+Entrée, et
 * le lecteur d'écran entend l'action.
 */
function StudioAddDoor({ lang, state, disabled }: { readonly lang: InterfaceLanguage; readonly state: StudioAddDoorState; readonly disabled: boolean }) {
  const hold = useDoorHold(disabled ? undefined : state.onCamera);
  const rebound = useRiseRebound(state.open);
  const hintId = useId();
  const label = translate(lang, 'story.studio.add');
  const hint = translate(lang, 'story.studio.background.cameraHold');
  return (
    <>
      <button
        type="button"
        data-story-option="add"
        data-story-tile
        aria-label={label}
        aria-pressed={state.open}
        aria-describedby={hintId}
        aria-keyshortcuts="Shift+Enter"
        title={`${label} · ${hint}`}
        disabled={disabled}
        {...hold}
        onClick={state.onToggle}
        onKeyDown={(event) => {
          if (disabled || event.key !== 'Enter' || !event.shiftKey) return;
          event.preventDefault();
          state.onCamera();
        }}
        className={`${STUDIO_ROUND_HOST} ${rebound}`.trim()}
        style={STUDIO_ROUND_HOST_STYLE}
      >
        <StudioRoundFace glyph={<Glyph name="plus" size={22} />} active={state.open} disabled={disabled} />
      </button>
      <span id={hintId} className="sr-only">
        {hint}
      </span>
    </>
  );
}
