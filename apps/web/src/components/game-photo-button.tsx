import { GlyphSvg } from '@/components/glyph';
import { PROGRESSION_GLYPHS } from '@/components/glyphs-progression';

import { GAME_BRAND } from './game-surface';
import { MeeshyGlassButton } from './kit/meeshy-glass-button';
import { MeeshyGlassScope } from './kit/meeshy-glass-tone';

/**
 * LE BOUTON « PHOTOGRAPHIER » DU JEU (#25400) — un seul dessin pour le même geste, comme iOS (`GameMissionsView`) :
 * la mission personnelle accomplie et les moments du carnet montent ce verre du kit, glyphe caméra, 44 px, nommé
 * « Photographier — titre » pour le lecteur d'écran.
 */
export function GamePhotoButton({ label, marker, onPress }: { readonly label: string; readonly marker: Readonly<Record<`data-${string}`, string>>; readonly onPress: () => void }) {
  return (
    <MeeshyGlassScope tone="theme" nested={false}>
      <MeeshyGlassButton
        label={label}
        size={44}
        glyphTint={GAME_BRAND}
        glyph={<GlyphSvg glyph={PROGRESSION_GLYPHS.camera} size={18} />}
        onPress={onPress}
        data={{ ...marker, 'data-game-photo-button': '' }}
      />
    </MeeshyGlassScope>
  );
}
