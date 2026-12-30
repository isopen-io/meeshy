import { AVATAR_ADORNMENT_LAW, resolveAvatarAdornments } from '@meeshy/shared/utils/avatar-adornments';
import { BATTERY_TONE_COLOR as TONE_INK, type BatteryTone } from '@/lib/battery/battery-tone';
import { ringRadius } from '@/lib/view/ring-radius';

/**
 * **LE DESSIN D'UNE BATTERIE** (#14147) — pur, sans hook : `Avatar` est appelé comme une fonction par des témoins
 * qui rejouent l'arbre sans dispatcher. Le remplissage suit le NIVEAU servi (jamais moins d'un trait visible, pour
 * qu'une batterie à 1 % ne se lise pas vide), la couleur suit la TEINTE ; un éclair dit la charge ; un téléphone
 * présumé éteint n'a qu'un contour. Toujours `aria-hidden` : l'hôte dit l'état avec des mots.
 */

/** Sous cette taille d'avatar, l'icône ne se lirait plus : elle ne se pose pas, l'avatar la DIT quand même. */
export const AVATAR_BATTERY_MIN_SIZE = AVATAR_ADORNMENT_LAW.battery.minAvatar;

/** Sous cette largeur dessinée, le chiffre ne se lirait plus : l'icône garde son remplissage, sans chiffre. */
export const BATTERY_LEVEL_MIN_WIDTH = 22;

/**
 * **L'ICÔNE BATTERIE SUR L'AVATAR** (#14147, spec 2026-12-06 § 3) — EN HAUT À GAUCHE (côté début de ligne), posée
 * par-dessus l'avatar : la présence garde le bas côté fin de ligne, le niveau de cercle le bas côté début. Le chiffre
 * du niveau s'écrit DANS l'icône quand elle est assez grande. Cachée hors épisode (l'hôte ne la pose que si un état
 * est servi). Sa taille et sa place sont celles de la loi partagée (#22621), lues sur l'EMPREINTE de l'avatar.
 */
export function AvatarBatteryBadge({
  badge,
  size,
  outerRadius,
}: {
  readonly badge: { readonly tone: BatteryTone; readonly level: number; readonly charging: boolean };
  readonly size: number;
  readonly outerRadius?: number | undefined;
}) {
  const { battery } = resolveAvatarAdornments({ nominal: size, ...ringRadius(outerRadius) });
  if (!battery.drawn) return null;
  return (
    <span
      data-avatar-battery={badge.tone}
      aria-hidden="true"
      className="pointer-events-none absolute grid place-items-center rounded-chip"
      style={{
        top: Math.round(battery.offset.y),
        insetInlineStart: Math.round(battery.offset.x),
        padding: '2px 3px',
        background: 'var(--color-ios-surface)',
        boxShadow: '0 0 0 1px color-mix(in srgb, var(--color-ios-ink-3) 30%, transparent)',
        color: 'var(--color-ios-ink)',
      }}
    >
      <BatteryGlyph level={badge.level} tone={badge.tone} charging={badge.charging} width={Math.round(battery.iconWidth)} showLevel={battery.showsLevel} />
    </span>
  );
}

const INNER_WIDTH = 16;
const MIN_FILL = 1.5;
const BODY_CENTER_X = 10.5;

export function BatteryGlyph({
  level,
  tone,
  charging,
  width = 18,
  outline = 'currentColor',
  ink,
  showLevel = false,
}: {
  readonly level: number;
  readonly tone: BatteryTone;
  readonly charging: boolean;
  readonly width?: number;
  /** Le contour : l'encre de l'hôte par défaut. */
  readonly outline?: string;
  /** Monochrome : tout le dessin à cette encre (la pastille porte déjà la teinte en fond). */
  readonly ink?: string;
  /** Écrire le niveau DANS l'icône (sans « % ») quand la largeur le permet. */
  readonly showLevel?: boolean;
}) {
  const bounded = Math.round(Math.min(100, Math.max(0, level)));
  const fill = tone === 'off' ? 0 : Math.max(MIN_FILL, (INNER_WIDTH * bounded) / 100);
  const writesLevel = showLevel && tone !== 'off' && width >= BATTERY_LEVEL_MIN_WIDTH;
  const glyph = (
    <svg data-battery-glyph={tone} aria-hidden="true" width={width} height={(width * 12) / 24} viewBox="0 0 24 12" fill="none" className="shrink-0">
      <rect x="0.75" y="0.75" width="19.5" height="10.5" rx="2.5" stroke={ink ?? (tone === 'off' ? TONE_INK.off : outline)} strokeWidth="1.5" />
      <rect x="21" y="3.75" width="2" height="4.5" rx="1" fill={ink ?? (tone === 'off' ? TONE_INK.off : outline)} />
      {fill === 0 ? null : <rect data-battery-fill={Math.round(fill * 10) / 10} x="2.5" y="2.5" width={fill} height="7" rx="1.2" fill={ink ?? TONE_INK[tone]} />}
      {charging ? (
        <path
          data-battery-bolt=""
          d="M11.4 1.6 7.6 6.6h2.6l-1 3.8 3.9-5h-2.6z"
          fill="var(--color-ios-ink)"
          stroke="var(--color-ios-surface)"
          strokeWidth="0.6"
          strokeLinejoin="round"
          opacity={writesLevel ? 0.45 : 1}
        />
      ) : null}
    </svg>
  );
  if (!writesLevel) return glyph;
  const unit = width / 24;
  return (
    <span data-battery-glyph-frame="" className="relative inline-grid shrink-0" style={{ width, height: (width * 12) / 24 }}>
      {glyph}
      <span
        data-battery-level={bounded}
        data-drawn-glyph={String(bounded)}
        aria-hidden="true"
        dir="ltr"
        className="pointer-events-none absolute leading-none"
        style={{
          left: `${(BODY_CENTER_X / 24) * 100}%`,
          top: `${(6.2 / 12) * 100}%`,
          transform: 'translate(-50%, -50%)',
          fontSize: (bounded === 100 ? 6.6 : 8) * unit,
          fontWeight: 800,
          color: 'var(--color-ios-ink)',
          WebkitTextStroke: `${1.6 * unit}px var(--color-ios-surface)`,
          paintOrder: 'stroke',
          fontVariantNumeric: 'tabular-nums',
        }}
      />
    </span>
  );
}
