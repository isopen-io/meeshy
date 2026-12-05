import { memo, useId } from 'react';
import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';
import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';

import { translate } from '@/lib/i18n-catalog';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useRingDesign } from '@/lib/profile-decor/author-ring';
import { relationLevelIcon, relationLevelLabel, relationLevelTint } from '@/lib/relations/level-labels';
import type { SelfViewer } from '@/lib/shared-locations/share-candidates';
import { initialsOf } from '@/lib/view/conversation';

import { Avatar } from './avatar';
import { Glyph, GlyphSvg } from './glyph';
import { FLOATING_GLYPHS } from './glyphs-floating';
import { MeeshyBadge } from './kit/meeshy-badge';
import { MeeshyPersonRow } from './kit/meeshy-person-row';

/**
 * **MA FICHE SUR LA CARTE** (#21568, #21569 ; iso `UnifiedMapSelfCard` d'iOS, commit 8af4d076cb) — ouverte en
 * touchant ma position. « Qui me voit » liste chaque destinataire de mon partage : son avatar décoré (contour,
 * présence, humeur), son nom résolu par l'annuaire, ce qu'il voit et jusqu'à quand, et la pastille de son cercle ;
 * la toucher règle le partage avec elle. La roue ouvre, par-dessus la carte, ce qui part avec ma position.
 *
 * NON MODALE, comme la fiche d'une personne (`shared-location-card.tsx`) : posée sous la carte, qui reste
 * manipulable. « Quelqu'un » ne reste qu'à qui l'annuaire ne connaît pas.
 */

export type ViewerFace = {
  readonly avatar: string | undefined;
  readonly presence: UserPresenceStatus | undefined;
  readonly mood: string | undefined;
  readonly ring: ServedProfileDecorItem | null;
};

const VIEWER_AVATAR = 40;

const timeOf = (language: InterfaceLanguage, at: number): string => new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' }).format(at);

export function viewerDetail(language: InterfaceLanguage, viewer: SelfViewer): string {
  const params = { time: timeOf(language, viewer.until) };
  const byPrecision = {
    exact: () => translateCircles(language, 'map.self.viewer.exact', params),
    neighborhood: () => translateCircles(language, 'map.self.viewer.neighborhood', params),
    city: () => translateCircles(language, 'map.self.viewer.city', params),
  } as const;
  return byPrecision[viewer.precision]();
}

function ViewerRow({
  language,
  viewer,
  face,
  divider,
  onPress,
}: {
  readonly language: InterfaceLanguage;
  readonly viewer: SelfViewer;
  readonly face: ViewerFace;
  readonly divider: boolean;
  readonly onPress: () => void;
}) {
  const ring = useRingDesign(face.ring);
  const name = viewer.name ?? translateCircles(language, 'positions.someone');
  const detail = viewerDetail(language, viewer);
  const circle = viewer.circle === undefined ? undefined : relationLevelLabel(language, viewer.circle);
  return (
    <div data-map-self-viewer={viewer.userId} {...(viewer.circle === undefined ? {} : { 'data-map-self-viewer-circle': viewer.circle })}>
      <MeeshyPersonRow
        title={name}
        subtitle={detail}
        size="regular"
        divider={divider}
        label={[translateCircles(language, 'map.self.viewer.a11y', { name }), circle, detail].filter((part) => part !== undefined).join(', ')}
        onPress={onPress}
        avatar={
          <Avatar
            initials={initialsOf(name)}
            color="var(--color-brand)"
            size={VIEWER_AVATAR}
            ring={ring}
            {...(face.avatar === undefined ? {} : { src: face.avatar })}
            {...(face.presence === undefined ? {} : { presence: face.presence })}
            {...(face.mood === undefined ? {} : { mood: face.mood, moodStill: true })}
            {...(viewer.name === null ? {} : { name: viewer.name })}
            redundant
          />
        }
        trailing={
          viewer.circle === undefined ? undefined : (
            <MeeshyBadge content={{ label: relationLevelLabel(language, viewer.circle) }} leading={{ glyph: <span aria-hidden="true">{relationLevelIcon(viewer.circle)}</span> }} surface="outline" tint={relationLevelTint(viewer.circle)} />
          )
        }
      />
    </div>
  );
}

export const MapSelfCard = memo(function MapSelfCard({
  language,
  viewers,
  faceOf,
  onViewer,
  onManage,
  onSettings,
  onClose,
}: {
  readonly language: InterfaceLanguage;
  readonly viewers: readonly SelfViewer[];
  readonly faceOf: (userId: string) => ViewerFace;
  readonly onViewer: (userId: string) => void;
  readonly onManage: () => void;
  readonly onSettings: () => void;
  readonly onClose: () => void;
}) {
  const titleId = useId();
  const viewersId = useId();
  return (
    <section
      data-map-self-card=""
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onClose();
      }}
      className="grid gap-2 rounded-t-card pb-2"
      style={{ backgroundColor: 'var(--color-ios-surface)', color: 'var(--color-ios-ink)', borderTop: '1px solid var(--color-border)' }}
    >
      <div className="flex items-center gap-1 px-4 pt-2">
        <h2 id={titleId} className="flex-1 text-title font-bold" style={{ color: 'var(--color-ios-ink)' }}>
          {translateCircles(language, 'map.self.title')}
        </h2>
        <button
          type="button"
          data-map-self-settings=""
          onClick={onSettings}
          aria-label={translateCircles(language, 'map.self.settings')}
          className="grid place-items-center rounded-chip transition-transform active:scale-[0.94] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ minHeight: 44, minWidth: 44, color: 'var(--color-ios-ink-2)' }}
        >
          <GlyphSvg glyph={FLOATING_GLYPHS.gear} size={20} />
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label={translate(language, 'common.close')}
          className="grid place-items-center rounded-chip transition-transform active:scale-[0.94] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ minHeight: 44, minWidth: 44, color: 'var(--color-ios-ink-2)' }}
        >
          <Glyph name="x" size={20} />
        </button>
      </div>
      <div className="grid gap-1 px-4 pb-2">
        <h3 id={viewersId} className="text-caption font-semibold" style={{ color: 'var(--color-ios-ink-2)' }}>
          {translateCircles(language, 'map.self.viewers')}
        </h3>
        {viewers.length === 0 ? (
          <p className="text-body" style={{ color: 'var(--color-ink-muted)' }}>
            {translateCircles(language, 'map.self.noViewers')}
          </p>
        ) : (
          <div role="list" aria-labelledby={viewersId} className="grid max-h-[224px] overflow-y-auto">
            {viewers.map((viewer, index) => (
              <div role="listitem" key={viewer.userId}>
                <ViewerRow language={language} viewer={viewer} face={faceOf(viewer.userId)} divider={index < viewers.length - 1} onPress={() => onViewer(viewer.userId)} />
              </div>
            ))}
          </div>
        )}
        <button
          type="button"
          data-map-self-manage=""
          onClick={onManage}
          className="mt-1 grid min-h-[48px] place-items-center rounded-card px-4 text-body font-bold transition-transform active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ backgroundColor: 'var(--color-brand)', color: 'var(--color-ios-on-brand)' }}
        >
          {translateCircles(language, 'shareLocation.action')}
        </button>
      </div>
    </section>
  );
});
