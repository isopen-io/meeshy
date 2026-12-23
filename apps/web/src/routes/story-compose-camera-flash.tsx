import { GlyphSvg } from '@/components/glyph';
import { MeeshyGlassButton } from '@/components/kit/meeshy-glass-button';
import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { THREAD_MENU_GLYPHS } from '@/components/glyphs-thread-menu';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { FLASH_INTENSITY_MIN, flashIntensityOf } from '@/lib/stories/studio-capture-gestures';
import { useRiseRebound } from '@/routes/studio-rebound';

// harmony-exempt: miroir de Color.yellow (ComposerSceneCameraBar.swift, ComposerFlashIntensitySlider.swift), à remonter dans le SDK (#8879)
const FLASH_ON_INK = '#FACC15';

/**
 * **LE FLASH ET SON CURSEUR DE VERRE** (#8672, jumelle de #8671) — le bouton
 * flash du kit, et, quand le sol blanc éclaire, le curseur dans sa propre
 * plaque de verre posée à sa suite (vers la fin de la ligne : à droite en
 * LTR, à gauche en RTL). Il règle l'intensité du blanc du sol.
 *
 * Replié, le curseur n'est ni visible ni atteignable (`visibility: hidden`
 * le retire du clavier et du lecteur d'écran) ; la plaque paraît par
 * l'opacité et la transformation seules (#25401), que Reduce Motion coupe. Pendant qu'on le règle, l'hôte
 * allume l'anneau blanc à l'intensité choisie (`onPreview`) : on voit ce
 * qu'on règle.
 */
export function StudioCameraFlash({
  lang,
  flash,
  sliderShown,
  intensity,
  onFlash,
  onIntensity,
  onPreview,
}: {
  readonly lang: InterfaceLanguage;
  readonly flash: boolean;
  readonly sliderShown: boolean;
  readonly intensity: number;
  readonly onFlash: (next: boolean) => void;
  readonly onIntensity: (next: number) => void;
  readonly onPreview: (previewing: boolean) => void;
}) {
  const percent = Math.round(flashIntensityOf(intensity) * 100);
  const end = () => onPreview(false);
  const rebound = useRiseRebound(flash);
  return (
    <div data-story-camera-flash-capsule={sliderShown ? 'open' : 'closed'} className={`relative mt-1.5 flex h-11 shrink-0 items-center ${sliderShown ? 'me-[176px]' : ''}`.trim()}>
      <MeeshyGlassButton
        label={translate(lang, 'story.studio.camera.flash')}
        glyph={<GlyphSvg glyph={THREAD_MENU_GLYPHS.lightning} size={18} />}
        onPress={() => onFlash(!flash)}
        size={44}
        tone="deep"
        activation={{ toggle: flash }}
        glyphTint={flash ? FLASH_ON_INK : undefined}
        className={`btn-press ${rebound}`.trim()}
        data={{ 'data-story-camera-flash': '' }}
      />
      <MeeshyGlass
        tone="deep"
        data-story-camera-flash-plate={sliderShown ? 'open' : 'closed'}
        className="studio-flash-plate absolute start-full top-0 ms-2 flex h-11 items-center rounded-full px-3.5"
        style={{ visibility: sliderShown ? 'visible' : 'hidden' }}
      >
        <input
          type="range"
          data-story-camera-flash-intensity
          min={FLASH_INTENSITY_MIN}
          max={1}
          step={0.05}
          value={flashIntensityOf(intensity)}
          aria-label={translate(lang, 'story.studio.camera.flash.intensity')}
          aria-valuetext={translate(lang, 'story.studio.camera.flash.intensityValue', { percent: String(percent) })}
          aria-hidden={sliderShown ? undefined : true}
          tabIndex={sliderShown ? 0 : -1}
          onInput={(event) => onIntensity(flashIntensityOf(event.currentTarget.value))}
          onChange={(event) => onIntensity(flashIntensityOf(event.currentTarget.value))}
          onPointerDown={() => onPreview(true)}
          onPointerUp={end}
          onPointerCancel={end}
          onKeyDown={() => onPreview(true)}
          onKeyUp={end}
          onBlur={end}
          className="h-11 w-[140px] shrink-0 cursor-pointer"
          style={{ accentColor: FLASH_ON_INK, touchAction: 'none' }}
        />
      </MeeshyGlass>
    </div>
  );
}
