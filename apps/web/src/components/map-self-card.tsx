import { memo, useId } from 'react';
import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';
import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';

import { translate } from '@/lib/i18n-catalog';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useRingDesign } from '@/lib/profile-decor/author-ring';
import { relationLevelIcon, relationLevelLabel, relationLevelTint } from '@/lib/relations/level-labels';
import type { SelfViewer } from '@/lib/shared-locations/share-candidates';
import { selfSummary, type SelfSummary } from '@/lib/map/unified-map-zone';
import { initialsOf } from '@/lib/view/conversation';

import { Avatar } from './avatar';
import { Glyph, GlyphSvg } from './glyph';
import { FLOATING_GLYPHS } from './glyphs-floating';
import { MeeshyBadge } from './kit/meeshy-badge';
import { MeeshyPersonRow } from './kit/meeshy-person-row';
import { useUnifiedMapPull } from './use-unified-map-pull';

/**
 * **MA FICHE SUR LA CARTE** (#21568, #21569 ; iso `UnifiedMapSelfCard` d'iOS, commit 8af4d076cb) — ouverte en
 * touchant ma position. « Qui me voit » liste chaque destinataire de mon partage : son avatar décoré (contour,
 * présence, humeur), son nom résolu par l'annuaire, ce qu'il voit et jusqu'à quand, et la pastille de son cercle ;
 * la toucher règle le partage avec elle. La roue ouvre, par-dessus la carte, ce qui part avec ma position.
 *
 * NON MODALE, comme les fiches des personnes : posée par-dessus la carte, qui reste manipulable. « Quelqu'un » ne
 * reste qu'à qui l'annuaire ne connaît pas.
 *
 * #21420 (#22653) : ma fiche ne dit jamais « personne ». Sans partage, elle offre de partager et de régler ; avec, elle
 * résume « Visible par N · précision au plus fin · jusqu'à l'échéance la plus proche », dit ce que je montre (précision,
 * point choisi, batterie), et offre Gérer et Tout arrêter ; sans ma position, elle le dit et propose de l'activer.
 *
 * Tirer son en-tête vers le bas (#22715, iso `UnifiedMapSelfCard.foldGesture`) : elle suit le doigt, et relâchée
 * au-delà des trois quarts de sa course, elle se replie (le web n'a pas de poignée : elle se referme).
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

const PRECISION_KEY = { exact: 'positions.card.exact', neighborhood: 'positions.card.neighborhood', city: 'positions.card.city' } as const;

type SelfStatus = { readonly shown: string; readonly spoken: string };

function statusOf(language: InterfaceLanguage, summary: SelfSummary, viewers: number): SelfStatus | null {
  if (!summary.shared) return null;
  const form = new Intl.PluralRules(language).select(viewers) === 'one' ? 'one' : 'other';
  const seen = translateCircles(language, form === 'one' ? 'map.profile.sharedWith.one' : 'map.profile.sharedWith.other', { count: String(viewers) });
  const precision = summary.finestPrecision === null ? null : translateCircles(language, PRECISION_KEY[summary.finestPrecision]);
  const until = summary.soonestEnd === null ? null : translateCircles(language, 'map.self.until', { time: timeOf(language, summary.soonestEnd) });
  const said = (head: string): string => [head, precision, until].filter((part): part is string => part !== null).join(' · ');
  return { shown: said(new Intl.NumberFormat(language).format(viewers)), spoken: said(seen) };
}

function SelfAction({ title, onPress, data, tone = 'brand' }: { readonly title: string; readonly onPress: () => void; readonly data: `data-${string}`; readonly tone?: 'brand' | 'danger' }) {
  return (
    <button
      type="button"
      {...{ [data]: '' }}
      onClick={onPress}
      className="btn-press grid min-h-[48px] place-items-center rounded-card px-4 text-body font-bold focus-visible:outline-2 focus-visible:outline-offset-2"
      style={tone === 'brand' ? { backgroundColor: 'var(--color-brand)', color: 'var(--color-ios-on-brand)' } : { backgroundColor: 'var(--color-panel)', color: 'var(--color-error)' }}
    >
      {title}
    </button>
  );
}

export const MapSelfCard = memo(function MapSelfCard({
  language,
  viewers,
  faceOf,
  located,
  sharesBattery,
  fixedPoint,
  onViewer,
  onManage,
  onStopAll,
  onEnableLocation,
  onSettings,
  onClose,
}: {
  readonly language: InterfaceLanguage;
  readonly viewers: readonly SelfViewer[];
  readonly faceOf: (userId: string) => ViewerFace;
  /** Ma position est connue : sinon, la fiche le dit et propose de l'activer. */
  readonly located: boolean;
  /** La batterie accompagne le partage en cours (servi par la relecture de mon partage). */
  readonly sharesBattery: boolean;
  /** Le partage en cours montre un point choisi, pas ma position réelle. */
  readonly fixedPoint: boolean;
  readonly onViewer: (userId: string) => void;
  readonly onManage: () => void;
  readonly onStopAll: () => void;
  readonly onEnableLocation: () => void;
  readonly onSettings: () => void;
  readonly onClose: () => void;
}) {
  const titleId = useId();
  const viewersId = useId();
  const pull = useUnifiedMapPull({ onCommit: onClose });
  const summary = selfSummary(viewers);
  const status = located ? statusOf(language, summary, viewers.length) : null;
  return (
    <section
      data-map-self-card=""
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onClose();
      }}
      className="grid gap-2 rounded-card pb-2"
      style={{ backgroundColor: 'var(--color-ios-surface)', color: 'var(--color-ios-ink)', border: '1px solid var(--color-border)', ...pull.style }}
    >
      <div data-map-self-header="" {...pull.handlers} className="flex items-center gap-1 px-4 pt-2" style={{ touchAction: 'pan-x' }}>
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h2 id={titleId} className="text-title font-bold" style={{ color: 'var(--color-ios-ink)' }}>
            {translateCircles(language, 'map.self.title')}
          </h2>
          {located ? null : (
            <p data-map-self-status="" className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
              {translateCircles(language, 'map.self.askable')}
            </p>
          )}
          {status === null ? null : (
            <p data-map-self-status="" className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
              <span aria-hidden="true" data-map-self-status-shown="" className="inline-flex items-center gap-1 tabular-nums">
                <Glyph name="eye" size={14} />
                {status.shown}
              </span>
              <span className="sr-only">{status.spoken}</span>
            </p>
          )}
        </div>
        <button
          type="button"
          data-map-self-settings=""
          onClick={onSettings}
          aria-label={translateCircles(language, 'map.self.settings')}
          className="btn-press grid place-items-center rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ minHeight: 44, minWidth: 44, color: 'var(--color-ios-ink-2)' }}
        >
          <GlyphSvg glyph={FLOATING_GLYPHS.gear} size={20} />
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label={translate(language, 'common.close')}
          className="btn-press grid place-items-center rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ minHeight: 44, minWidth: 44, color: 'var(--color-ios-ink-2)' }}
        >
          <Glyph name="x" size={20} />
        </button>
      </div>
      <div className="grid gap-2 px-4 pb-2">
        {summary.shared ? (
          <>
            <h3 id={viewersId} className="text-caption font-semibold" style={{ color: 'var(--color-ios-ink-2)' }}>
              {translateCircles(language, 'map.self.viewers')}
            </h3>
            <div role="list" aria-labelledby={viewersId} className="grid overflow-y-auto" style={{ maxHeight: 224 }}>
              {viewers.map((viewer, index) => (
                <div role="listitem" key={viewer.userId}>
                  <ViewerRow language={language} viewer={viewer} face={faceOf(viewer.userId)} divider={index < viewers.length - 1} onPress={() => onViewer(viewer.userId)} />
                </div>
              ))}
            </div>
            <h3 className="text-caption font-semibold" style={{ color: 'var(--color-ios-ink-2)' }}>
              {translateCircles(language, 'map.self.shown')}
            </h3>
            <div data-map-self-shown="" className="flex flex-wrap gap-2">
              {summary.finestPrecision === null ? null : <MeeshyBadge content={{ label: translateCircles(language, PRECISION_KEY[summary.finestPrecision]) }} surface="outline" tint="var(--color-brand)" />}
              {fixedPoint ? <MeeshyBadge content={{ label: translateCircles(language, 'map.self.fixedPoint') }} surface="outline" tint="var(--color-brand)" /> : null}
              {sharesBattery ? <MeeshyBadge content={{ label: translateCircles(language, 'map.self.battery') }} surface="outline" tint="var(--color-brand)" /> : null}
            </div>
          </>
        ) : null}
        <div className="mt-1 grid gap-2">
          {located ? null : <SelfAction title={translateCircles(language, 'map.self.enable')} onPress={onEnableLocation} data="data-map-self-enable" />}
          <SelfAction title={translateCircles(language, summary.shared ? 'map.self.manage' : 'shareLocation.action')} onPress={onManage} data="data-map-self-manage" />
          {summary.shared ? <SelfAction title={translateCircles(language, 'map.self.stopAll')} onPress={onStopAll} data="data-map-self-stop-all" tone="danger" /> : null}
        </div>
      </div>
    </section>
  );
});
