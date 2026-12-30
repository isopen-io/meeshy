import type { KeyboardEvent, ReactNode, Ref } from 'react';

import { steppedTab } from '@/lib/profile/tabs';
import { LAYER_MOTION_CURVE, LAYER_MOTION_MS } from '@/lib/view/layer-presence';

/**
 * **LA BARRE D'ONGLETS QUI S'ÉPINGLE** (#6330, #17909) — celle du profil et celle de la fiche d'une conversation :
 * une seule mécanique, épinglée en haut du défilement qui la porte (`sticky`), un filet de 2 px qui glisse sous
 * l'onglet actif.
 *
 * Onglets ARIA : un seul onglet dans l'ordre de tabulation (l'actif), les
 * flèches parcourent la liste DANS LE SENS DE LECTURE — une interface arabe
 * avance avec la flèche gauche —, Début et Fin vont aux extrémités, et un
 * onglet qui prend le focus s'ouvre. La sélection ne repose jamais sur la
 * seule couleur : le filet et la graisse la portent aussi.
 *
 * **Le LIBELLÉ actif est à l'encre, pas à l'accent** — écart assumé avec iOS :
 * mesuré au gate, l'accent tombe à 4,22:1 en sombre et la marque à 4,47:1 en
 * clair, sous l'AA d'un libellé de 15 px. L'accent garde l'icône et le filet,
 * qui ne sont pas du texte.
 */
export type PinnedTab<T extends string> = {
  readonly id: T;
  readonly label: string;
  readonly icon?: ReactNode;
  /** Une pastille (« 3 » demandes en attente), avec ce qu'elle dit au lecteur d'écran. */
  readonly badge?: { readonly text: string; readonly label: string } | undefined;
};

export const pinnedTabId = (base: string, tab: string): string => `${base}-tab-${tab}`;
export const pinnedTabPanelId = (base: string, tab: string): string => `${base}-panel-${tab}`;

const isRtl = (element: Element): boolean => getComputedStyle(element).direction === 'rtl' || element.closest('[dir="rtl"]') !== null;

const BESIDE = 'gap-1.5 px-1 pt-2.5 pb-3 text-secondary';

/** Au téléphone, l'icône passe AU-DESSUS du mot : à côté, quatre onglets coupaient « Membres » dès 390 px. */
const STACKED = 'flex-col gap-0.5 px-0.5 pt-2 pb-2.5 text-chip sm:flex-row sm:gap-1.5 sm:px-1 sm:pt-2.5 sm:pb-3 sm:text-secondary';

export function PinnedTabs<T extends string>({
  label,
  tabs,
  active,
  onChange,
  idBase,
  accent = 'var(--color-ios-brand)',
  marker,
  className = '',
  barRef,
}: {
  /** Ce que la liste d'onglets est, pour le lecteur d'écran. */
  readonly label: string;
  readonly tabs: readonly PinnedTab<T>[];
  readonly active: T;
  readonly onChange: (tab: T) => void;
  readonly idBase: string;
  readonly accent?: string;
  /** Le nom de la barre dans la page : `data-<marker>-tabs`, `data-<marker>-tab`. */
  readonly marker: string;
  readonly className?: string;
  readonly barRef?: Ref<HTMLDivElement>;
}) {
  const ids = tabs.map(({ id }) => id);
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = steppedTab({ tabs: ids, current: active, key: event.key, rtl: isRtl(event.currentTarget) });
    if (next === null) return;
    event.preventDefault();
    onChange(next);
    document.getElementById(pinnedTabId(idBase, next))?.focus();
  };

  return (
    <div
      ref={barRef}
      role="tablist"
      aria-label={label}
      {...{ [`data-${marker}-tabs`]: '' }}
      className={`sticky top-0 z-10 flex min-w-0 px-4 ${className}`}
      style={{
        backgroundColor: 'var(--color-ios-surface)',
        borderBottom: '1px solid color-mix(in srgb, var(--color-ios-ink-3) 22%, transparent)',
      }}
    >
      {tabs.map(({ id, label: text, icon, badge }) => {
        const selected = id === active;
        return (
          <button
            key={id}
            id={pinnedTabId(idBase, id)}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={pinnedTabPanelId(idBase, id)}
            {...(badge === undefined ? {} : { 'aria-label': `${text}, ${badge.label}` })}
            tabIndex={selected ? 0 : -1}
            {...{ [`data-${marker}-tab`]: id }}
            onClick={() => onChange(id)}
            onKeyDown={onKeyDown}
            className={`btn-press-fade relative flex min-h-11 min-w-0 flex-1 items-center justify-center focus-visible:outline-2 focus-visible:-outline-offset-2 ${icon === undefined ? BESIDE : STACKED}`}
            style={{
              color: selected ? 'var(--color-ios-ink)' : 'var(--color-ios-ink-2)',
              fontWeight: selected ? 700 : 600,
              outlineColor: accent,
            }}
          >
            {icon === undefined ? null : (
              <span aria-hidden="true" className="grid shrink-0 place-items-center" style={selected ? { color: accent } : undefined}>
                {icon}
              </span>
            )}
            <span className={icon === undefined ? 'whitespace-nowrap' : 'max-w-full min-w-0 truncate'}>{text}</span>
            {badge === undefined ? null : (
              <span
                aria-hidden="true"
                {...{ [`data-${marker}-tab-badge`]: id }}
                className="grid place-items-center rounded-chip px-1.5 text-chip font-bold"
                style={{ minWidth: 18, height: 18, color: 'var(--color-ios-on-brand)', backgroundColor: 'var(--ios-indigo-600)' }}
              >
                {badge.text}
              </span>
            )}
          </button>
        );
      })}
      {/* UN SEUL FILET, qui glisse vers l'onglet choisi (#18331). Sa piste se compte TOUJOURS depuis la gauche, puis se
          retourne en arabe : sans `direction`, le filet partait déjà de la droite et le miroir le renvoyait à gauche. */}
      <span aria-hidden="true" className="pointer-events-none absolute inset-x-4 bottom-0 h-0.5 rtl:-scale-x-100" style={{ direction: 'ltr' }}>
        <span
          {...{ [`data-${marker}-tab-indicator`]: '' }}
          className="block h-full px-2 transition-transform motion-reduce:transition-none"
          style={{ width: `${100 / tabs.length}%`, transform: `translateX(${Math.max(0, ids.indexOf(active)) * 100}%)`, transitionDuration: `${LAYER_MOTION_MS}ms`, transitionTimingFunction: LAYER_MOTION_CURVE }}
        >
          <span className="block h-full rounded-chip" style={{ backgroundColor: accent }} />
        </span>
      </span>
    </div>
  );
}
