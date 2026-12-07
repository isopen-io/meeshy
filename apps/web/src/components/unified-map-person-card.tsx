import { memo, useId, useRef, useState, type ReactNode } from 'react';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import type { SharedLocationMotion, SharedLocationPrecision } from '@meeshy/shared/types/shared-location-constants';
import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';
import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';

import type { BatteryBadge } from '@/lib/battery/battery-view';
import { previewFreshnessOf } from '@/lib/discover/friend-preview';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { formatDistance } from '@/lib/map/publications';
import { remainingMinutes, shownMotion, type CardOverflow } from '@/lib/map/unified-map-people';
import type { PersonAction, RailDirection, UnifiedMapDistance } from '@/lib/map/unified-map-rules';
import type { ListeningBand } from '@/lib/now-playing/listening-band';
import { useRingDesign } from '@/lib/profile-decor/author-ring';
import { relationLevelIcon, relationLevelLabel, relationLevelTint } from '@/lib/relations/level-labels';
import { remainingWords } from '@/lib/shared-locations/position-card';
import { initialsOf } from '@/lib/view/conversation';
import { talkieHoldHandlers } from '@/routes/user-profile-talkie';

import { Avatar } from './avatar';
import { Glyph, GlyphSvg, type GlyphShape } from './glyph';
import { UNIFIED_MAP_GLYPHS } from './glyphs-unified-map';
import { MeeshyBadge } from './kit/meeshy-badge';
import { MeeshyGlassButton } from './kit/meeshy-glass-button';
import { MeeshyActionGrid, MeeshyLabeledAction } from './kit/meeshy-labeled-action';

/**
 * **LA FICHE D'UNE PERSONNE SUR LA CARTE** (#22652, iso `UnifiedMapPersonCard` d'iOS, vues A2 à A4) : qui (l'avatar
 * complet, le cercle), où et depuis quand, à quelle distance de moi (« à environ » pour un partage flou, une invitation
 * à autoriser ma position sans elle), ce que le lien montre (déplacement frais, batterie, écoute — seulement servis et
 * ouverts), le temps restant, et les actions sous le pouce ; le reste derrière ⋯. Ce qui est fermé est absent, sans
 * cadenas. ↑ et ↓ passent à la personne voisine, Échap rend la carte.
 *
 * Au clavier et au lecteur d'écran (#22715, iso des actions d'accessibilité d'iOS) : la fiche annonce ses touches, sa
 * grille d'actions est un seul arrêt de Tab que les flèches parcourent (et dont ↑ ↓ ne changent pas de personne), et
 * Échap referme d'abord ⋯ avant la fiche.
 */

export type PersonCardModel = {
  readonly id: string;
  readonly name: string;
  readonly avatar: string | undefined;
  readonly presence: UserPresenceStatus | undefined;
  readonly circle: RelationLevel | undefined;
  readonly precision: SharedLocationPrecision;
  readonly updatedAt: string;
  readonly expiresAt: string;
  readonly motion: SharedLocationMotion | undefined;
  readonly distance: UnifiedMapDistance;
  readonly actions: readonly PersonAction[];
  readonly overflow: readonly CardOverflow[];
  /** Déjà filtrés par le cercle (`cardSignalsOpen`) : la fiche ne montre que ce qu'elle reçoit. */
  readonly battery: BatteryBadge | undefined;
  readonly listening: ListeningBand | undefined;
  /** Le contour servi de son avatar (#10946) ; absent, aucun. */
  readonly ringRef?: ServedProfileDecorItem | null;
};

export type PersonCardHandlers = {
  readonly onCall: () => void;
  readonly onWrite: () => void;
  /** Le talkie de la carte ; absent, pas de bouton talkie. */
  readonly talkie: { readonly press: () => void; readonly release: () => void } | undefined;
  readonly onBring: () => void;
  readonly onOverflow: (item: CardOverflow) => void;
  readonly onAuthorizeLocation: () => void;
  readonly onStep: (direction: RailDirection) => void;
  readonly onDismiss?: () => void;
};

const AVATAR = 48;
const MOTION_KEY = { walking: 'map.motion.walking', running: 'map.motion.running', cycling: 'map.motion.cycling', automotive: 'map.motion.automotive' } as const;
const MOTION_GLYPH: Readonly<Record<keyof typeof MOTION_KEY, GlyphShape>> = {
  walking: UNIFIED_MAP_GLYPHS.personSimpleWalk,
  running: UNIFIED_MAP_GLYPHS.personSimpleRun,
  cycling: UNIFIED_MAP_GLYPHS.bicycle,
  automotive: UNIFIED_MAP_GLYPHS.car,
};
const OVERFLOW_KEY = { directions: 'positions.card.directions', shareMine: 'positions.card.shareMine', askExtend: 'map.card.askExtend', pullBattery: 'map.card.pullBattery' } as const satisfies Readonly<Record<CardOverflow, string>>;
const PRECISION_KEY = { exact: 'positions.card.exact', neighborhood: 'positions.card.neighborhood', city: 'positions.card.city' } as const satisfies Readonly<Record<SharedLocationPrecision, string>>;

function distanceText(language: InterfaceLanguage, distance: UnifiedMapDistance): string | null {
  if (distance.kind === 'unknown') return null;
  const said = formatDistance(language, distance.meters);
  if (distance.kind === 'approximate') return translateCircles(language, 'map.card.distanceApprox', { distance: said });
  return distance.walkingMinutes === null
    ? translateCircles(language, 'map.card.distanceFar', { distance: said })
    : translateCircles(language, 'map.card.distanceWalk', { distance: said, minutes: String(distance.walkingMinutes) });
}

const tint = (circle: RelationLevel | undefined): string => (circle === undefined ? 'var(--color-brand)' : relationLevelTint(circle));

function Signal({ data, glyph, text, label }: { readonly data: `data-${string}`; readonly glyph: ReactNode | null; readonly text: string; readonly label?: string }) {
  return (
    <span {...{ [data]: '' }} {...(label === undefined ? {} : { 'aria-label': label })}>
      <MeeshyBadge content={{ label: text }} {...(glyph === null ? {} : { leading: { glyph } })} surface="outline" tint="var(--color-ios-ink-2)" />
    </span>
  );
}

const percentOf = (language: InterfaceLanguage, level: number): string => new Intl.NumberFormat(language, { style: 'percent' }).format(level / 100);

export const UnifiedMapPersonCard = memo(function UnifiedMapPersonCard({ language, model, now, handlers }: { readonly language: InterfaceLanguage; readonly model: PersonCardModel; readonly now: number; readonly handlers: PersonCardHandlers }) {
  const [more, setMore] = useState(false);
  const section = useRef<HTMLElement>(null);
  const moreId = useId();
  const titleId = useId();
  const motion = shownMotion({ motion: model.motion, updatedAt: model.updatedAt, now });
  const left = remainingMinutes({ expiresAt: model.expiresAt, now });
  const distance = distanceText(language, model.distance);
  const freshness = previewFreshnessOf(language, Date.parse(model.updatedAt), now);
  const ring = useRingDesign(model.ringRef ?? null);
  const where = [translateCircles(language, PRECISION_KEY[model.precision]), freshness].filter((part): part is string => part !== null && part !== '').join(' · ');
  const action = (kind: PersonAction, node: ReactNode) => (
    <span key={kind} data-unified-map-card-action={kind} className="contents">
      {node}
    </span>
  );
  return (
    <section
      ref={section}
      data-unified-map-card={model.id}
      aria-labelledby={titleId}
      aria-keyshortcuts="ArrowUp ArrowDown Escape"
      {...{ 'aria-description': translateCircles(language, 'map.card.keys') }}
      tabIndex={-1}
      onKeyDown={(event) => {
        /* La grille d'actions garde ses flèches (elle les a déjà consommées) : ↑ ↓ n'y changent pas de personne. */
        if (event.defaultPrevented) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          handlers.onStep(event.key === 'ArrowDown' ? 'next' : 'previous');
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          if (!more) return handlers.onDismiss?.();
          setMore(false);
          section.current?.focus();
        }
      }}
      className="grid gap-3 rounded-card p-4"
      style={{ backgroundColor: 'var(--color-ios-surface)', color: 'var(--color-ios-ink)', border: '1px solid var(--color-border)' }}
    >
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="shrink-0">
          <Avatar
            ring={ring}
            initials={initialsOf(model.name)}
            color={tint(model.circle)}
            size={AVATAR}
            name={model.name}
            redundant
            {...(model.avatar === undefined ? {} : { src: model.avatar })}
            {...(model.presence === undefined ? {} : { presence: model.presence })}
            {...(model.battery === undefined ? {} : { battery: model.battery })}
            {...(model.listening === undefined ? {} : { listening: model.listening })}
          />
        </span>
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h3 id={titleId} className="truncate text-body font-semibold">
            {model.name}
          </h3>
          <p className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
            {where}
          </p>
        </div>
        {model.circle === undefined ? null : (
          <span data-unified-map-card-circle={model.circle} className="shrink-0">
            <MeeshyBadge content={{ label: relationLevelLabel(language, model.circle) }} leading={{ glyph: <span aria-hidden="true">{relationLevelIcon(model.circle)}</span> }} surface="outline" tint={tint(model.circle)} />
          </span>
        )}
        <MeeshyGlassButton
          size={44}
          tone="plain"
          label={translateCircles(language, 'map.card.more')}
          glyph={<GlyphSvg glyph={UNIFIED_MAP_GLYPHS.dotsThree} size={20} />}
          activation={{ expanded: more, controls: moreId }}
          onPress={() => setMore((open) => !open)}
        />
      </div>
      {distance !== null ? (
        <p data-unified-map-card-distance="" className="flex items-center gap-1.5 text-body font-semibold">
          <GlyphSvg glyph={UNIFIED_MAP_GLYPHS.navigationArrow} size={16} />
          {distance}
        </p>
      ) : (
        <button
          type="button"
          onClick={handlers.onAuthorizeLocation}
          className="btn-press min-h-[44px] justify-self-start text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ color: tint(model.circle) }}
        >
          {translateCircles(language, 'map.card.authorize')}
        </button>
      )}
      <div className="flex flex-wrap gap-2">
        {motion === null ? null : <Signal data="data-unified-map-card-motion" glyph={<GlyphSvg glyph={MOTION_GLYPH[motion]} size={14} />} text={translateCircles(language, MOTION_KEY[motion])} />}
        {model.battery === undefined ? null : <Signal data="data-unified-map-card-battery" glyph={null} text={percentOf(language, model.battery.level)} label={model.battery.spoken} />}
        {left === null ? null : (
          <Signal data="data-unified-map-card-remaining" glyph={<GlyphSvg glyph={UNIFIED_MAP_GLYPHS.hourglass} size={14} />} text={translateCircles(language, 'positions.card.remaining', { time: remainingWords(language, left) })} />
        )}
        {model.listening === undefined ? null : <Signal data="data-unified-map-card-listening" glyph={<span aria-hidden="true">{model.listening.glyph}</span>} text={model.listening.text} label={model.listening.spoken} />}
      </div>
      <MeeshyActionGrid columns={{ fixed: 4 }}>
        {model.actions.map((kind) => {
          if (kind === 'call') return action(kind, <MeeshyLabeledAction title={translateCircles(language, 'map.card.call')} glyph={<Glyph name="phone" size={22} />} onPress={handlers.onCall} />);
          if (kind === 'write') return action(kind, <MeeshyLabeledAction title={translateCircles(language, 'map.card.write')} glyph={<GlyphSvg glyph={UNIFIED_MAP_GLYPHS.chatCircle} size={22} />} onPress={handlers.onWrite} />);
          if (kind === 'bring') return action(kind, <MeeshyLabeledAction title={translateCircles(language, 'bring.action')} glyph={<GlyphSvg glyph={UNIFIED_MAP_GLYPHS.bellRinging} size={22} />} onPress={handlers.onBring} />);
          const talkie = handlers.talkie;
          if (talkie === undefined) return null;
          return action(
            kind,
            <button
              type="button"
              aria-label={translateCircles(language, 'map.card.talkie')}
              {...{ 'aria-description': translateCircles(language, 'map.card.talkieHint') }}
              {...talkieHoldHandlers({ onPress: talkie.press, onRelease: talkie.release })}
              className="btn-press grid min-h-[44px] justify-items-center gap-1 rounded-card p-1 text-caption font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{ color: tint(model.circle), touchAction: 'none' }}
            >
              <GlyphSvg glyph={UNIFIED_MAP_GLYPHS.broadcast} size={22} />
              <span aria-hidden="true">{translateCircles(language, 'map.card.talkie')}</span>
            </button>,
          );
        })}
      </MeeshyActionGrid>
      {more ? (
        <ul id={moreId} className="grid gap-1">
          {model.overflow.map((item) => (
            <li key={item}>
              <button
                type="button"
                data-unified-map-card-more={item}
                onClick={() => handlers.onOverflow(item)}
                className="btn-press min-h-[44px] w-full rounded-card px-3 text-start text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{ backgroundColor: 'var(--color-panel)', color: 'var(--color-ios-ink)' }}
              >
                {translateCircles(language, OVERFLOW_KEY[item])}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
});
