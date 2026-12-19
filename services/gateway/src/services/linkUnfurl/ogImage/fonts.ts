/**
 * LES POLICES DE L'IMAGE D'APERÇU (#21169).
 *
 * Le moteur de texte de `sharp` (Pango) ne voit que les polices que fontconfig
 * connaît, et l'image Docker de la passerelle n'a que `fonts-dejavu-core`. Les
 * huit typographies de l'Imager voyagent donc AVEC la passerelle
 * (`assets/og-fonts/`, provenance et licences dans son `NOTICE.md`) et chaque
 * texte nomme son fichier (`fontfile`). Un caractère qu'elles ne couvrent pas
 * (arabe, cyrillique) retombe sur les polices du système.
 *
 * `PANGOCAIRO_BACKEND=fc` force fontconfig là où Pango en préférerait un autre
 * (CoreText sous macOS, en développement) : sans lui, `fontfile` est ignoré et
 * le texte sort dans la police par défaut de la machine. Sous Linux, c'est déjà
 * le seul moteur.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { PublicationVisualTypeface } from '@meeshy/shared/utils/publication-visual-seed';

export type OgFont = {
  /** Le fichier, sous `assets/og-fonts/`. */
  readonly file: string;
  /** La description Pango, sans taille : la famille telle que le fichier la nomme, puis la graisse. */
  readonly family: string;
  /** Le facteur de taille de la planche (`TYPEFACES[i][3]`) : une cursive se lit plus grande. */
  readonly scale: number;
};

export const OG_TYPEFACE_FONTS: Readonly<Record<PublicationVisualTypeface, OgFont>> = {
  rond: { file: 'fredoka-600.ttf', family: 'Fredoka Light, SemiBold', scale: 1 },
  didone: { file: 'prata.ttf', family: 'Prata', scale: 1 },
  plume: { file: 'caveat-700.ttf', family: 'Caveat Bold', scale: 1.12 },
  affiche: { file: 'anton.ttf', family: 'Anton', scale: 1 },
  futur: { file: 'saira-condensed-800.ttf', family: 'Saira Condensed ExtraBold', scale: 1.04 },
  machine: { file: 'cutive.ttf', family: 'Cutive', scale: 0.9 },
  marqueur: { file: 'permanent-marker.ttf', family: 'Permanent Marker', scale: 0.9 },
  systeme: { file: 'manrope.ttf', family: 'Manrope ExtraLight, Bold', scale: 1 }
};

export type OgUiWeight = 'SemiBold' | 'Bold' | 'ExtraBold';

/** L'habillage (auteur, type, marque, durée) : Manrope, la police d'interface du web. */
export const ogUiFont = (weight: OgUiWeight): OgFont => ({ file: 'manrope.ttf', family: `Manrope ExtraLight, ${weight}`, scale: 1 });

/**
 * L'émoji de la pastille d'humeur (#22628) : la police d'émojis en couleur du SYSTÈME,
 * que l'étage d'exécution de l'image installe (`fonts-noto-color-emoji`, Dockerfile) —
 * elle ne voyage pas avec la passerelle (10 Mo), fontconfig la trouve par son nom.
 */
export const OG_EMOJI_FONT_FAMILY = 'Noto Color Emoji';

/** Les guillemets du motif `guillemets` sont toujours en Prata, comme sur la planche. */
export const OG_QUOTE_FONT: OgFont = OG_TYPEFACE_FONTS.didone;

export function ogFontsDirCandidates(cwd: string = process.cwd(), env: NodeJS.ProcessEnv = process.env): readonly string[] {
  return [env.MEESHY_OG_FONTS_DIR, join(cwd, 'assets/og-fonts'), join(cwd, 'services/gateway/assets/og-fonts')].filter(
    (dir): dir is string => typeof dir === 'string' && dir.length > 0
  );
}

let resolvedDir: string | undefined;

export function ogFontsDir(): string {
  const candidates = ogFontsDirCandidates();
  resolvedDir ??= candidates.find((candidate) => existsSync(candidate)) ?? candidates[candidates.length - 1];
  return resolvedDir;
}

export const ogFontFile = (font: OgFont): string => join(ogFontsDir(), font.file);

/** À appeler avant le premier texte : Pango lit son moteur à la création de sa table de polices. */
export function preparePangoFontBackend(env: NodeJS.ProcessEnv = process.env): void {
  if (!env.PANGOCAIRO_BACKEND) env.PANGOCAIRO_BACKEND = 'fc';
}
