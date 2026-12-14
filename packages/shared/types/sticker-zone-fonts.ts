/**
 * LES POLICES D'UNE ZONE DE TEXTE (#23530) — écrit par `apps/web/scripts/sticker-zone-fonts/run.ts` depuis les
 * fichiers de `apps/web/public/stickers/catalogue/fonts/` ; `--check` refuse un écart. Ne se modifie pas à
 * la main.
 */

/** Les chasses d'une police par classe de glyphe (`stickerZoneGlyphClass`), en fraction de la taille. */
export type StickerZoneFontAdvances = {
  readonly space: number;
  readonly narrow: number;
  readonly wide: number;
  readonly capital: number;
  readonly small: number;
  readonly symbol: number;
};

/** Une police servie sous `/stickers/catalogue/<file>`, à sa graisse (`wght`) si elle est variable. */
export type StickerZoneFont = {
  readonly file: string;
  readonly weight: number | null;
  readonly advances: StickerZoneFontAdvances;
};

export const STICKER_ZONE_FONTS: Readonly<Record<string, StickerZoneFont>> = {
  'allura': { file: 'fonts/allura.ttf', weight: null, advances: { space: 0.219, narrow: 0.257, wide: 1.095, capital: 0.868, small: 0.583, symbol: 0.773 } },
  'anton': { file: 'fonts/anton.ttf', weight: null, advances: { space: 0.235, narrow: 0.249, wide: 1.057, capital: 0.5, small: 0.506, symbol: 0.547 } },
  'baloo2-800': { file: 'fonts/baloo2.ttf', weight: 800, advances: { space: 0.2, narrow: 0.298, wide: 1.069, capital: 0.705, small: 0.606, symbol: 0.714 } },
  'bangers': { file: 'fonts/bangers.ttf', weight: null, advances: { space: 0.195, narrow: 0.302, wide: 0.987, capital: 0.525, small: 0.525, symbol: 0.626 } },
  'bebas-neue': { file: 'fonts/bebas-neue.ttf', weight: null, advances: { space: 0.16, narrow: 0.5, wide: 0.696, capital: 0.427, small: 0.427, symbol: 0.5 } },
  'bungee': { file: 'fonts/bungee.ttf', weight: null, advances: { space: 0.225, narrow: 0.695, wide: 1.031, capital: 0.759, small: 0.759, symbol: 0.75 } },
  'cabin-sketch-700': { file: 'fonts/cabin-sketch-700.ttf', weight: null, advances: { space: 0.225, narrow: 0.291, wide: 0.918, capital: 0.723, small: 0.689, symbol: 0.716 } },
  'caveat-700': { file: 'fonts/caveat.ttf', weight: 700, advances: { space: 0.242, narrow: 0.33, wide: 0.784, capital: 0.619, small: 0.473, symbol: 0.559 } },
  'caveat-brush': { file: 'fonts/caveat-brush.ttf', weight: null, advances: { space: 0.212, narrow: 0.252, wide: 0.803, capital: 0.553, small: 0.47, symbol: 0.64 } },
  'courier-prime-700': { file: 'fonts/courier-prime-700.ttf', weight: null, advances: { space: 0.6, narrow: 0.6, wide: 0.6, capital: 0.6, small: 0.6, symbol: 0.6 } },
  'covered-by-your-grace': { file: 'fonts/covered-by-your-grace.ttf', weight: null, advances: { space: 0.401, narrow: 0.36, wide: 0.98, capital: 0.75, small: 0.735, symbol: 0.583 } },
  'finger-paint': { file: 'fonts/finger-paint.ttf', weight: null, advances: { space: 0.35, narrow: 0.347, wide: 1.056, capital: 0.781, small: 0.685, symbol: 0.724 } },
  'fredoka-700': { file: 'fonts/fredoka.ttf', weight: 700, advances: { space: 0.235, narrow: 0.311, wide: 1.068, capital: 0.782, small: 0.577, symbol: 0.768 } },
  'gloria-hallelujah': { file: 'fonts/gloria-hallelujah.ttf', weight: null, advances: { space: 0.451, narrow: 0.272, wide: 0.982, capital: 0.858, small: 0.69, symbol: 0.687 } },
  'gochi-hand': { file: 'fonts/gochi-hand.ttf', weight: null, advances: { space: 0.237, narrow: 0.314, wide: 0.988, capital: 0.672, small: 0.599, symbol: 0.514 } },
  'knewave': { file: 'fonts/knewave.ttf', weight: null, advances: { space: 0.312, narrow: 0.421, wide: 0.976, capital: 0.833, small: 0.667, symbol: 0.833 } },
  'londrina-sketch': { file: 'fonts/londrina-sketch.ttf', weight: null, advances: { space: 0.2, narrow: 0.36, wide: 0.716, capital: 0.518, small: 0.531, symbol: 0.669 } },
  'luckiest-guy': { file: 'fonts/luckiest-guy.ttf', weight: null, advances: { space: 0.196, narrow: 0.452, wide: 1.044, capital: 0.704, small: 0.691, symbol: 0.607 } },
  'neonderthaw': { file: 'fonts/neonderthaw.ttf', weight: null, advances: { space: 0.237, narrow: 0.562, wide: 1.469, capital: 1.389, small: 0.56, symbol: 1 } },
  'orbitron-800': { file: 'fonts/orbitron.ttf', weight: 800, advances: { space: 0.315, narrow: 0.332, wide: 1.375, capital: 1.003, small: 0.834, symbol: 0.828 } },
  'parisienne': { file: 'fonts/parisienne.ttf', weight: null, advances: { space: 0.293, narrow: 0.5, wide: 1.581, capital: 1.255, small: 0.724, symbol: 0.555 } },
  'patrick-hand': { file: 'fonts/patrick-hand.ttf', weight: null, advances: { space: 0.23, narrow: 0.266, wide: 0.682, capital: 0.655, small: 0.495, symbol: 0.572 } },
  'permanent-marker': { file: 'fonts/permanent-marker.ttf', weight: null, advances: { space: 0.371, narrow: 0.534, wide: 1.154, capital: 0.79, small: 0.687, symbol: 0.755 } },
  'pinyon-script': { file: 'fonts/pinyon-script.ttf', weight: null, advances: { space: 0.246, narrow: 0.374, wide: 1.054, capital: 0.858, small: 0.731, symbol: 0.513 } },
  'quicksand-600': { file: 'fonts/quicksand.ttf', weight: 600, advances: { space: 0.278, narrow: 0.263, wide: 0.967, capital: 0.762, small: 0.634, symbol: 0.692 } },
  'quicksand-700': { file: 'fonts/quicksand.ttf', weight: 700, advances: { space: 0.28, narrow: 0.294, wide: 0.964, capital: 0.759, small: 0.638, symbol: 0.704 } },
  'rock-salt': { file: 'fonts/rock-salt.ttf', weight: null, advances: { space: 0.411, narrow: 0.526, wide: 1.607, capital: 1.471, small: 0.972, symbol: 1.136 } },
  'rubik-wet-paint': { file: 'fonts/rubik-wet-paint.ttf', weight: null, advances: { space: 0.186, narrow: 0.33, wide: 1.005, capital: 0.772, small: 0.735, symbol: 0.725 } },
  'rye': { file: 'fonts/rye.ttf', weight: null, advances: { space: 0.245, narrow: 0.415, wide: 1.203, capital: 0.841, small: 0.715, symbol: 0.68 } },
  'share-tech-mono': { file: 'fonts/share-tech-mono.ttf', weight: null, advances: { space: 0.54, narrow: 0.54, wide: 0.54, capital: 0.54, small: 0.54, symbol: 0.54 } },
  'space-mono-700': { file: 'fonts/space-mono-700.ttf', weight: null, advances: { space: 0.612, narrow: 0.612, wide: 0.612, capital: 0.612, small: 0.612, symbol: 0.612 } },
  'special-elite': { file: 'fonts/special-elite.ttf', weight: null, advances: { space: 0.293, narrow: 0.569, wide: 0.916, capital: 0.653, small: 0.661, symbol: 0.682 } },
  'tilt-neon': { file: 'fonts/tilt-neon.ttf', weight: null, advances: { space: 0.215, narrow: 0.315, wide: 1.023, capital: 0.732, small: 0.592, symbol: 0.7 } },
};
