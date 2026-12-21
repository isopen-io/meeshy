import { memo, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import type { SharedLocationServedArrival } from '@meeshy/shared/types/shared-location';
import type { SharedLocationMotion, SharedLocationPrecision } from '@meeshy/shared/types/shared-location-constants';
import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';
import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';

import type { BatteryBadge } from '@/lib/battery/battery-view';
import type { BringAvailabilityView } from '@/lib/bring/bring-api';
import { bringSpokenCount } from '@/lib/bring/bring-remaining-badge';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { formatDistance } from '@/lib/map/publications';
import { MAP_DENSITY } from '@/lib/map/unified-map-chrome-law';
import { remainingMinutes, shownMotion, SHOWN_MOTION_KEY, type CardOverflow } from '@/lib/map/unified-map-people';
import { shownVitals, vitalShown, vitalSpoken, type CardVital, type CardVitalKind, type ServedVitals } from '@/lib/map/unified-map-vitals';
import type { PersonAction, RailDirection, UnifiedMapDistance } from '@/lib/map/unified-map-rules';
import type { ListeningBand } from '@/lib/now-playing/listening-band';
import { useRingDesign } from '@/lib/profile-decor/author-ring';
import { relationLevelIcon, relationLevelLabel, relationLevelTint } from '@/lib/relations/level-labels';
import { arrivalWords, shownArrival } from '@/lib/shared-locations/arrival';
import { remainingWords } from '@/lib/shared-locations/position-card';
import { whereStampOf, whereStampText } from '@/lib/shared-locations/where-stamp';
import type { AuthorStoryRing } from '@/lib/view/author-story-ring';
import { initialsOf } from '@/lib/view/conversation';
import { identityTarget } from '@/lib/view/identity-target';
import { talkieHoldHandlers } from '@/routes/user-profile-talkie';

import '@/styles/unified-map.css';
import { Avatar } from './avatar';
import { BringBadge } from './bring-badge';
import { CallAvailabilityGlyph } from './call-availability-glyph';
import { Glyph, GlyphSvg, type GlyphShape } from './glyph';
import { UNIFIED_MAP_GLYPHS } from './glyphs-unified-map';
import { MeeshyBadge } from './kit/meeshy-badge';
import { MeeshyGlassButton, MeeshyGlassButtonFace } from './kit/meeshy-glass-button';
import { MeeshyActionGrid } from './kit/meeshy-labeled-action';
import { TalkieSpectrumField } from './talkie-spectrum-field';
import { UnwellGlyph } from './unwell-glyph';

/**
 * **LA FICHE D'UNE PERSONNE SUR LA CARTE** (#22652, iso `UnifiedMapPersonCard` d'iOS, vues A2 à A4) : qui (l'avatar
 * complet), depuis quand, à quelle distance de moi, ce que le lien montre (déplacement frais, écoute — seulement servis
 * et ouverts), le temps restant, et les actions sous le pouce ; le reste derrière ⋯. Ce qui est fermé est absent, sans
 * cadenas. ↑ et ↓ passent à la personne voisine, Échap rend la carte.
 *
 * ÉPURE (#24044) : des glyphes et des mots simples. Sous le nom, l'ÂGE seul de la position (« il y a 4 min »). Le
 * cercle et la batterie vivent sur l'AVATAR, jamais une seconde fois en toutes lettres. La distance est le chiffre seul
 * derrière son glyphe (« ≈ » pour un partage flou) et c'est le LIEN d'itinéraire ; sans ma position, le lien reste, au
 * glyphe seul, à côté de l'invitation à l'autoriser. Ce que l'œil ne lit plus — cercle, précision, niveau de batterie —
 * reste dans le nom accessible de la fiche.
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
  /** « Jusqu'à l'arrivée » tel que servi (#24711, lecteur exact seulement) ; absent, rien n'est dit. */
  readonly arrival?: SharedLocationServedArrival;
  readonly distance: UnifiedMapDistance;
  /** L'itinéraire vers sa position telle que servie (`directionsHref`). */
  readonly directions: string;
  readonly actions: readonly PersonAction[];
  readonly overflow: readonly CardOverflow[];
  /** Déjà filtrés par le cercle (`cardSignalsOpen`) : la fiche ne montre que ce qu'elle reçoit. */
  readonly battery: BatteryBadge | undefined;
  readonly listening: ListeningBand | undefined;
  /** Le contour servi de son avatar (#10946) ; absent, aucun. */
  readonly ringRef?: ServedProfileDecorItem | null;
  /** Ce que la passerelle sert du Bring vers elle : la pastille « 1 » et le compte dit (#24076). */
  readonly bringAvailability?: BringAvailabilityView | null;
  /** Sa vie servie (malaise, dispo pour un appel, pas du jour, dernière présence) ; jugée à l'instant (#25271). */
  readonly vitals?: ServedVitals;
  /** Son humeur publiée, telle que servie ; absente, aucune. */
  readonly mood?: string;
  /** Sa story : l'anneau, et l'avatar qui l'ouvre (#25271) ; absente, aucun anneau. */
  readonly storyRing?: AuthorStoryRing;
  /** Son pseudo : une story déjà vue laisse le toucher de l'avatar à son profil (`identityTarget`). */
  readonly handle?: string;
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

const AVATAR = MAP_DENSITY.cardAvatar;
const ACTION_GLYPH = MAP_DENSITY.chromeGlyph;
const MOTION_GLYPH: Readonly<Record<keyof typeof SHOWN_MOTION_KEY, GlyphShape>> = {
  walking: UNIFIED_MAP_GLYPHS.personSimpleWalk,
  running: UNIFIED_MAP_GLYPHS.personSimpleRun,
  cycling: UNIFIED_MAP_GLYPHS.bicycle,
  automotive: UNIFIED_MAP_GLYPHS.car,
};
const OVERFLOW_KEY = {
  shareMine: 'positions.card.shareMine',
  askExtend: 'map.card.askExtend',
  pullBattery: 'map.card.pullBattery',
  askWellbeing: 'map.card.askWellbeing',
  askCall: 'map.card.askCall',
} as const satisfies Readonly<Record<CardOverflow, string>>;
const PRECISION_KEY = { exact: 'positions.card.exact', neighborhood: 'positions.card.neighborhood', city: 'positions.card.city' } as const satisfies Readonly<Record<SharedLocationPrecision, string>>;

type SaidDistance = { readonly shown: string; readonly spoken: string };

function distanceOf(language: InterfaceLanguage, distance: UnifiedMapDistance): SaidDistance | null {
  if (distance.kind === 'unknown') return null;
  const figure = formatDistance(language, distance.meters);
  if (distance.kind === 'exact') return { shown: figure, spoken: figure };
  return { shown: `≈ ${figure}`, spoken: translateCircles(language, 'map.card.distanceApprox', { distance: figure }) };
}

const LINK_OUT = { target: '_blank', rel: 'noopener noreferrer' } as const;

const tint = (circle: RelationLevel | undefined): string => (circle === undefined ? 'var(--color-brand)' : relationLevelTint(circle));

function Signal({ data, glyph, text, label }: { readonly data: `data-${string}`; readonly glyph: ReactNode | null; readonly text: string; readonly label?: string }) {
  return (
    <span {...{ [data]: '' }} {...(label === undefined ? {} : { 'aria-label': label })}>
      <MeeshyBadge content={{ label: text }} {...(glyph === null ? {} : { leading: { glyph } })} surface="outline" tint="var(--color-ios-ink-2)" size={MAP_DENSITY.cardBadge} />
    </span>
  );
}

const VITAL_TONE: Readonly<Record<CardVitalKind, string>> = { unwell: 'var(--color-warn)', callAvailable: 'var(--color-ok)', steps: 'var(--color-ios-ink-2)', lastSeen: 'var(--color-ios-ink-2)' };
const VITAL_GLYPH = 12;

function vitalGlyph(kind: CardVitalKind): ReactNode {
  if (kind === 'unwell') return <UnwellGlyph size={VITAL_GLYPH} />;
  if (kind === 'callAvailable') return <CallAvailabilityGlyph size={VITAL_GLYPH} />;
  return <GlyphSvg glyph={kind === 'steps' ? UNIFIED_MAP_GLYPHS.footprints : UNIFIED_MAP_GLYPHS.clock} size={VITAL_GLYPH} />;
}

/**
 * CE QU'ELLE VIT (#25271, iso `vitalsLine` d'iOS) : le malaise en tête et en couleur d'alerte, puis la dispo pour un
 * appel, les pas du jour et la dernière présence — un glyphe et une valeur courte chacun. Muette : le nom accessible de
 * la fiche dit les phrases entières.
 */
function VitalsLine({ language, vitals, now }: { readonly language: InterfaceLanguage; readonly vitals: readonly CardVital[]; readonly now: number }) {
  if (vitals.length === 0) return null;
  return (
    <p data-unified-map-card-vitals="" aria-hidden="true" className="flex min-w-0 items-center gap-3 overflow-hidden whitespace-nowrap text-caption font-semibold">
      {vitals.map((vital) => (
        <span key={vital.kind} data-unified-map-card-vital={vital.kind} className="inline-flex shrink-0 items-center gap-1 tabular-nums" style={{ color: VITAL_TONE[vital.kind] }}>
          {vitalGlyph(vital.kind)}
          {vitalShown({ language, vital, now })}
        </span>
      ))}
    </p>
  );
}

function DenseAction({ title, label, glyph, tint, badge = null, onPress }: { readonly title: string; readonly label?: string; readonly glyph: ReactNode; readonly tint: string; readonly badge?: ReactNode; readonly onPress: () => void }) {
  return (
    <button type="button" data-kit-action-hit="" {...(label === undefined ? {} : { 'aria-label': label })} onClick={onPress} className="map-dense-action btn-press focus-visible:outline-2 focus-visible:outline-offset-2">
      <span aria-hidden="true" className="map-dense-action__disc bring-badge-host" style={{ '--map-action-tint': tint } as CSSProperties}>
        <MeeshyGlassButtonFace size={MAP_DENSITY.actionDisc} tone="theme" glyphTint={tint} glyph={glyph} />
        {badge}
      </span>
      <span aria-hidden={label === undefined ? undefined : 'true'}>{title}</span>
    </button>
  );
}

export const UnifiedMapPersonCard = memo(function UnifiedMapPersonCard({
  language,
  model,
  now,
  handlers,
  talking = false,
}: {
  readonly language: InterfaceLanguage;
  readonly model: PersonCardModel;
  readonly now: number;
  readonly handlers: PersonCardHandlers;
  /** Je lui parle en talkie : le spectre de ma voix occupe toute la fiche (#24075). */
  readonly talking?: boolean;
}) {
  const [more, setMore] = useState(false);
  const section = useRef<HTMLElement>(null);
  const moreId = useId();
  const titleId = useId();
  const detailId = useId();
  const motion = shownMotion({ motion: model.motion, updatedAt: model.updatedAt, now });
  const left = remainingMinutes({ expiresAt: model.expiresAt, now });
  const arriving = shownArrival({ arrival: model.arrival, updatedAt: model.updatedAt, now });
  const distance = distanceOf(language, model.distance);
  const stamp = whereStampOf(model.updatedAt, now);
  const directions = translateCircles(language, 'positions.card.directions');
  const ring = useRingDesign(model.ringRef ?? null);
  const accent = tint(model.circle);
  const bringTitle = translateCircles(language, 'bring.action');
  const bringCount = bringSpokenCount(language, model.bringAvailability ?? null);
  const vitals = shownVitals({ circle: model.circle, served: model.vitals ?? {}, now });
  const opensIdentity = identityTarget({ username: model.handle, storyRing: model.storyRing }) !== null;
  const detail = [
    model.circle === undefined ? undefined : relationLevelLabel(language, model.circle),
    translateCircles(language, PRECISION_KEY[model.precision]),
    model.battery?.spoken,
    ...vitals.map((vital) => vitalSpoken({ language, vital, now })),
  ]
    .filter((part): part is string => part !== undefined && part !== '')
    .join(', ');
  const action = (kind: PersonAction, node: ReactNode) => (
    <span key={kind} data-unified-map-card-action={kind} className="contents">
      {node}
    </span>
  );
  return (
    <section
      ref={section}
      data-unified-map-card={model.id}
      aria-labelledby={`${titleId} ${detailId}`}
      aria-keyshortcuts="ArrowUp ArrowDown Escape"
      {...{ 'aria-description': translateCircles(language, 'map.card.keys') }}
      {...(talking ? { 'data-unified-map-card-talking': '' } : {})}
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
      className="relative isolate grid gap-2 overflow-hidden rounded-card p-3"
      style={{ backgroundColor: 'var(--color-ios-surface)', color: 'var(--color-ios-ink)', border: '1px solid var(--color-border)' }}
    >
      {talking ? <TalkieSpectrumField tint={accent} origin="62% 100%" /> : null}
      <div className="flex items-center gap-3">
        <span {...(opensIdentity ? {} : { 'aria-hidden': 'true' as const })} className="shrink-0">
          <Avatar
            ring={ring}
            initials={initialsOf(model.name)}
            color={tint(model.circle)}
            size={AVATAR}
            name={model.name}
            redundant={!opensIdentity}
            {...(model.mood === undefined ? {} : { mood: model.mood })}
            {...(model.storyRing === undefined ? {} : { storyRing: model.storyRing })}
            {...(model.handle === undefined ? {} : { profileUsername: model.handle })}
            {...(model.avatar === undefined ? {} : { src: model.avatar })}
            {...(model.presence === undefined ? {} : { presence: model.presence })}
            {...(model.battery === undefined ? {} : { battery: model.battery })}
            {...(model.listening === undefined ? {} : { listening: model.listening })}
            {...(model.circle === undefined ? {} : { circle: { level: model.circle, icon: relationLevelIcon(model.circle), spoken: relationLevelLabel(language, model.circle) } })}
          />
        </span>
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h3 id={titleId} className="truncate text-body font-semibold">
            {model.name}
          </h3>
          {stamp === null && distance === null ? null : (
            <div className="flex items-center gap-3">
              {stamp === null ? null : (
                <p data-unified-map-card-age="" className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
                  {whereStampText(language, stamp, now)}
                </p>
              )}
              {distance === null ? null : (
                <a
                  data-unified-map-card-distance=""
                  href={model.directions}
                  {...LINK_OUT}
                  aria-label={`${directions}, ${distance.spoken}`}
                  className="btn-press -my-3 inline-flex min-h-[44px] shrink-0 items-center gap-1 text-body font-semibold tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2"
                  style={{ color: accent }}
                >
                  <GlyphSvg glyph={UNIFIED_MAP_GLYPHS.navigationArrow} size={14} />
                  {distance.shown}
                </a>
              )}
            </div>
          )}
          <VitalsLine language={language} vitals={vitals} now={now} />
          <span id={detailId} className="sr-only">
            {detail}
          </span>
        </div>
        {model.overflow.length === 0 ? null : (
          <MeeshyGlassButton
            size={MAP_DENSITY.chromeButton}
            tone="theme"
            label={translateCircles(language, 'map.card.more')}
            glyph={<GlyphSvg glyph={UNIFIED_MAP_GLYPHS.dotsThree} size={MAP_DENSITY.chromeGlyph} />}
            activation={{ expanded: more, controls: moreId }}
            onPress={() => setMore((open) => !open)}
          />
        )}
      </div>
      {distance !== null ? null : (
        <div className="flex items-center gap-2">
          <a
            data-unified-map-card-directions=""
            href={model.directions}
            {...LINK_OUT}
            aria-label={directions}
            className="btn-press grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ color: tint(model.circle) }}
          >
            <GlyphSvg glyph={UNIFIED_MAP_GLYPHS.navigationArrow} size={20} />
          </a>
          <button
            type="button"
            data-unified-map-card-authorize=""
            aria-label={translateCircles(language, 'map.card.authorize')}
            onClick={handlers.onAuthorizeLocation}
            className="btn-press inline-flex min-h-[44px] items-center gap-1.5 text-start text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ color: tint(model.circle) }}
          >
            <GlyphSvg glyph={UNIFIED_MAP_GLYPHS.mapPin} size={16} />
            {translateCircles(language, 'map.card.authorizeShort')}
          </button>
        </div>
      )}
      {arriving === null ? null : (
        <p data-unified-map-card-arrival="" className="text-body font-semibold tabular-nums" style={{ color: accent }}>
          {arrivalWords(language, arriving).text}
        </p>
      )}
      {motion === null && left === null && model.listening === undefined ? null : (
        <div data-unified-map-card-signals="" className="flex flex-wrap gap-2">
          {motion === null ? null : <Signal data="data-unified-map-card-motion" glyph={<GlyphSvg glyph={MOTION_GLYPH[motion]} size={12} />} text={translateCircles(language, SHOWN_MOTION_KEY[motion])} />}
          {left === null ? null : (
            <Signal data="data-unified-map-card-remaining" glyph={<GlyphSvg glyph={UNIFIED_MAP_GLYPHS.hourglass} size={12} />} text={translateCircles(language, 'positions.card.remaining', { time: remainingWords(language, left) })} />
          )}
          {model.listening === undefined ? null : <Signal data="data-unified-map-card-listening" glyph={<span aria-hidden="true">{model.listening.glyph}</span>} text={model.listening.text} label={model.listening.spoken} />}
        </div>
      )}
      <MeeshyActionGrid columns={{ fixed: 4 }}>
        {model.actions.map((kind) => {
          if (kind === 'call') return action(kind, <DenseAction title={translateCircles(language, 'map.card.call')} tint={accent} glyph={<Glyph name="phone" size={ACTION_GLYPH} />} onPress={handlers.onCall} />);
          if (kind === 'write') return action(kind, <DenseAction title={translateCircles(language, 'map.card.write')} tint={accent} glyph={<GlyphSvg glyph={UNIFIED_MAP_GLYPHS.chatCircle} size={ACTION_GLYPH} />} onPress={handlers.onWrite} />);
          if (kind === 'bring') {
            return action(
              kind,
              <DenseAction
                title={bringTitle}
                {...(bringCount === null ? {} : { label: `${bringTitle}, ${bringCount}` })}
                tint="var(--color-error)"
                glyph={<GlyphSvg glyph={UNIFIED_MAP_GLYPHS.bellRinging} size={ACTION_GLYPH} />}
                badge={<BringBadge language={language} availability={model.bringAvailability ?? null} />}
                onPress={handlers.onBring}
              />,
            );
          }
          const talkie = handlers.talkie;
          if (talkie === undefined) return null;
          return action(
            kind,
            <button
              type="button"
              aria-label={translateCircles(language, 'map.card.talkie')}
              aria-pressed={talking}
              {...{ 'aria-description': translateCircles(language, 'map.card.talkieHint') }}
              {...talkieHoldHandlers({ onPress: talkie.press, onRelease: talkie.release })}
              className="map-dense-action btn-press focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{ touchAction: 'none' }}
            >
              <span aria-hidden="true" className="map-dense-action__disc" style={{ '--map-action-tint': accent } as CSSProperties}>
                <MeeshyGlassButtonFace size={MAP_DENSITY.actionDisc} tone="theme" kind={talking ? 'active' : 'normal'} glyphTint={accent} glyph={<GlyphSvg glyph={UNIFIED_MAP_GLYPHS.broadcast} size={ACTION_GLYPH} />} />
              </span>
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
