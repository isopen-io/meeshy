import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { PLAYBACK_SPEEDS, speedLabel } from '@/lib/view/media-transport';
import type { MediaPlayback } from '@/lib/view/use-media-playback';

import { GlyphSvg } from './glyph';
import { MEDIA_TRANSPORT_GLYPHS } from './glyphs-media-transport';
import type { ViewerMenuItem } from './viewer-chrome-menu';

/**
 * CE QUE LE « ⋯ » D'UNE VIDÉO OFFRE (#9577, #21530) — les vitesses, groupées,
 * puis l'image dans l'image ; et ce que son disque dit (la vitesse choisie).
 * Une seule écriture pour ses deux hôtes : la colonne de la page vidéo, et le
 * menu unique d'un plateau court, où l'hôte y joint ce que le rail a replié.
 */
export type ViewerVideoMenuModel = {
  readonly label: string;
  readonly badge: string | null;
  readonly items: readonly ViewerMenuItem[];
};

export function viewerVideoMenu(playback: Pick<MediaPlayback, 'rate' | 'pictureInPicture' | 'setRate' | 'togglePictureInPicture'>, language: InterfaceLanguage): ViewerVideoMenuModel {
  const { rate, pictureInPicture } = playback;
  const speed = translate(language, 'media.video.speed');
  return {
    label: translate(language, 'media.video.more_options'),
    badge: rate === 1 ? null : speedLabel(rate, language),
    items: [
      ...PLAYBACK_SPEEDS.map((value) => ({
        key: `speed-${value}`,
        label: speedLabel(value, language),
        glyph: null,
        checked: rate === value,
        group: speed,
        onSelect: () => playback.setRate(value),
      })),
      {
        key: 'pip',
        label: translate(language, pictureInPicture === 'active' ? 'media.video.pip.exit' : 'media.video.pip.enter'),
        glyph: <GlyphSvg glyph={MEDIA_TRANSPORT_GLYPHS.pictureInPicture} size={18} />,
        onSelect: pictureInPicture === 'unsupported' ? undefined : playback.togglePictureInPicture,
      },
    ],
  };
}
