import { memo, useRef, useState } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';
import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';

import { appQueryClient } from '@/lib/api/query-client';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { railKeyTarget } from '@/lib/map/unified-map-keys';
import { railHandle, type RailEntry } from '@/lib/map/unified-map-people';
import { useRingDesign } from '@/lib/profile-decor/author-ring';
import { pinLifeLabel, usePinLife } from '@/lib/shared-locations/pin-life';
import { initialsOf } from '@/lib/view/conversation';

import { Avatar } from './avatar';
import { GlyphSvg } from './glyph';
import { UNIFIED_MAP_GLYPHS } from './glyphs-unified-map';

/**
 * **LE RAIL, INDEX DES PERSONNES** (#22652, iso `UnifiedMapPeopleRail` d'iOS), au bord de tête (à droite en RTL) :
 * moi, les personnes dans l'ordre du rail (du plus près au plus loin), puis, estompés, les partages qui viennent de
 * finir — les toucher redemande la position. Côté publications il se replie en poignée (le premier avatar, « +N »).
 * Une liste pour le lecteur d'écran, des cibles de 44 px ; des valeurs et des rappels, aucun modèle observé. Au
 * clavier (#22715), un seul arrêt de Tab (la personne choisie), que ↑ ↓ Début Fin déplacent d'entrée en entrée.
 */

export type RailFace = {
  readonly name: string;
  readonly avatar: string | undefined;
  readonly presence: UserPresenceStatus | undefined;
  /** Ce que dit le nom de son épingle (`rowText`) : le rail le redit, vie comprise, pour qui n'a pas la carte (#20658). */
  readonly spoken?: string;
  /** Le contour servi de son avatar (#10946) ; absent, aucun. */
  readonly ringRef?: ServedProfileDecorItem | null;
};

const AVATAR = 36;
const TARGET = 44;

function RailAvatar({ face }: { readonly face: RailFace }) {
  const ring = useRingDesign(face.ringRef ?? null);
  return (
    <Avatar
      ring={ring}
      initials={initialsOf(face.name)}
      color="var(--color-brand)"
      size={AVATAR}
      name={face.name}
      redundant
      {...(face.avatar === undefined ? {} : { src: face.avatar })}
      {...(face.presence === undefined ? {} : { presence: face.presence })}
    />
  );
}

function labelOf(language: InterfaceLanguage, entry: RailEntry, face: RailFace): string {
  if (entry.kind === 'me') return translateCircles(language, 'map.rail.me');
  if (entry.kind === 'ended') return translateCircles(language, 'map.rail.ended', { name: face.name });
  return face.spoken ?? face.name;
}

/** Une entrée du rail : la vie de la personne (écoute, batterie, appel…) est lue dans SON cache, comme son épingle. */
function RailCell({
  language,
  entry,
  face,
  client,
  onPress,
  tabbable,
  onFocus,
}: {
  readonly language: InterfaceLanguage;
  readonly entry: RailEntry;
  readonly face: RailFace;
  readonly client: QueryClient;
  readonly onPress: () => void;
  /** L'arrêt de Tab du rail (#22715) : une seule entrée l'a, les flèches le déplacent. */
  readonly tabbable: boolean;
  readonly onFocus: () => void;
}) {
  const life = usePinLife(entry.kind === 'person' ? entry.id : '', language, client);
  const label = labelOf(language, entry, face);
  return (
    <button
      type="button"
      data-unified-map-rail-entry={entry.id}
      data-kind={entry.kind}
      aria-label={entry.kind === 'person' ? pinLifeLabel(label, life) : label}
      {...(entry.selected ? { 'aria-current': 'true' as const } : {})}
      tabIndex={tabbable ? 0 : -1}
      onFocus={onFocus}
      onClick={onPress}
      className="btn-press grid place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{
        width: TARGET,
        height: TARGET,
        opacity: entry.kind === 'ended' ? 0.45 : 1,
        boxShadow: entry.selected ? 'inset 0 0 0 2px var(--color-brand)' : undefined,
      }}
    >
      <span aria-hidden="true">
        <RailAvatar face={face} />
      </span>
    </button>
  );
}

export const UnifiedMapRail = memo(function UnifiedMapRail({
  language,
  expanded,
  entries,
  faceOf,
  me,
  onMe,
  onPerson,
  onEnded,
  onExpand,
  client = appQueryClient,
}: {
  readonly language: InterfaceLanguage;
  readonly expanded: boolean;
  readonly entries: readonly RailEntry[];
  readonly faceOf: (userId: string) => RailFace;
  readonly me: RailFace;
  readonly onMe: () => void;
  readonly onPerson: (userId: string) => void;
  /** Toucher un partage fini redemande la position. */
  readonly onEnded: (userId: string) => void;
  readonly onExpand: () => void;
  /** Le cache des signaux de vie ; celui de l'app par défaut. */
  readonly client?: QueryClient;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const stop = focused !== null && focused < entries.length ? focused : Math.max(0, entries.findIndex((entry) => entry.selected));
  if (!expanded) {
    const summary = railHandle(entries.filter((entry) => entry.kind === 'person').map((entry) => entry.id));
    return (
      <button
        type="button"
        data-unified-map-rail-handle=""
        aria-label={translateCircles(language, 'map.rail.handle')}
        onClick={onExpand}
        className="btn-press pointer-events-auto absolute start-2 top-1/2 z-10 grid -translate-y-1/2 justify-items-center gap-1 rounded-full p-2 focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ minWidth: TARGET, minHeight: TARGET, backgroundColor: 'var(--color-ios-surface)', border: '1px solid var(--color-border)' }}
      >
        {summary.leadId === null ? <GlyphSvg glyph={UNIFIED_MAP_GLYPHS.mapPin} size={20} /> : <RailAvatar face={faceOf(summary.leadId)} />}
        {summary.others > 0 ? (
          <span aria-hidden="true" className="text-caption font-bold" style={{ color: 'var(--color-ios-ink)' }}>
            +{summary.others}
          </span>
        ) : null}
      </button>
    );
  }
  return (
    <nav
      data-unified-map-rail=""
      aria-label={translateCircles(language, 'map.rail.label')}
      className="pointer-events-auto absolute start-2 top-1/2 z-10 max-h-[60%] -translate-y-1/2 overflow-y-auto rounded-full p-1"
      style={{ backgroundColor: 'var(--color-ios-surface)', border: '1px solid var(--color-border)', scrollbarWidth: 'none' }}
    >
      <ul
        ref={list}
        className="grid gap-1"
        onKeyDown={(event) => {
          const next = railKeyTarget({ index: stop, count: entries.length, key: event.key });
          if (next === null) return;
          event.preventDefault();
          setFocused(next);
          list.current?.querySelectorAll<HTMLElement>('[data-unified-map-rail-entry]')[next]?.focus();
        }}
      >
        {entries.map((entry, index) => {
          const face = entry.kind === 'me' ? me : faceOf(entry.id);
          return (
            <li key={entry.id}>
              <RailCell
                language={language}
                entry={entry}
                face={face}
                client={client}
                tabbable={index === stop}
                onFocus={() => setFocused(index)}
                onPress={() => (entry.kind === 'me' ? onMe() : entry.kind === 'ended' ? onEnded(entry.id) : onPerson(entry.id))}
              />
            </li>
          );
        })}
      </ul>
    </nav>
  );
});
