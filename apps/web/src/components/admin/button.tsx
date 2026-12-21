import type { ReactNode } from 'react';

import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';

import { BRAND, EDGE, INK, SURFACE } from './tone';

export type AdminButtonTone = 'primary' | 'secondary' | 'danger';

/**
 * `'md'` (défaut) : 44 px, le geste d'une ligne — son libellé ne se replie JAMAIS (#10461) : dans une
 * cellule serrée, c'est le groupe qui passe à la ligne entre deux gestes, pas « Mettre hors / ligne ».
 * `'lg'` : 52 px, le GROS bouton d'une carte ou d'une feuille (#10562), qui peut replier un long libellé.
 * `'icon'` : un DISQUE de 44 px, le geste qui ne porte qu'un glyphe (le ⋯, #25532) — jamais étiré ni élargi
 * par le rembourrage d'un libellé ; son nom passe par `label`.
 */
export type AdminButtonSize = 'md' | 'lg' | 'icon';

const SIZE: Readonly<Record<AdminButtonSize, { readonly height: number; readonly className: string }>> = {
  md: { height: 44, className: 'rounded-chip px-4 whitespace-nowrap' },
  lg: { height: 52, className: 'rounded-card px-5' },
  icon: { height: 44, className: 'shrink-0 rounded-full whitespace-nowrap' },
};

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2';

const DANGER_FILLED = { className: 'text-ios-on-brand', style: { backgroundColor: 'var(--color-danger)', border: '1px solid transparent' } } as const;

const WRAP = { whiteSpace: 'normal', maxWidth: '100%', flexWrap: 'wrap', paddingInline: 'clamp(0.75rem, 3vw, 1rem)' } as const;

const TONE_STYLE: Readonly<Record<AdminButtonTone, { readonly className: string; readonly style: Readonly<Record<string, string>> }>> = {
  /* Un aplat de la marque, comme `AdminConfirmSheet` et `AdminErrorState` : jamais un dégradé vers
     l'indigo clair, sous lequel le texte blanc tombait à ~3:1. */
  primary: { className: 'text-ios-on-brand', style: { backgroundColor: BRAND, border: '1px solid transparent' } },
  secondary: { className: '', style: { backgroundColor: SURFACE, color: INK, border: `1px solid ${EDGE}` } },
  danger: {
    className: '',
    style: { backgroundColor: SURFACE, color: 'var(--color-danger)', border: '1px solid color-mix(in srgb, var(--color-danger) 40%, transparent)' },
  },
};

/**
 * **LE BOUTON D'ADMINISTRATION** (#8876) — un seul dessin pour les gestes des fiches, de la
 * composition d'une diffusion et du barème : 44 px de haut, un aplat de la marque pour l'action
 * principale (un seul par écran), une surface bordée pour la secondaire, le ton du danger pour
 * ce qui retire ou ferme. Compact : jamais étiré sur la largeur d'une carte. `size="lg"` (52 px)
 * dessine les GROS boutons des cartes et des feuilles (#10562).
 *
 * `busy` désactive ET se dit (`aria-busy`) : un geste en cours ne repart pas.
 */
export function AdminButton({
  type = 'button',
  tone = 'secondary',
  size = 'md',
  disabled = false,
  busy = false,
  wrap = false,
  filled = false,
  label,
  popup,
  onClick,
  data,
  children,
}: {
  readonly type?: 'button' | 'submit';
  readonly tone?: AdminButtonTone;
  readonly size?: AdminButtonSize;
  readonly disabled?: boolean;
  readonly busy?: boolean;
  /**
   * Le libellé passe à la ligne au lieu de sortir de sa colonne : l'action d'un en-tête de page,
   * seule sur sa ligne à 195 px (zoom de 200 % sur un téléphone, #22164).
   */
  readonly wrap?: boolean;
  /** Le danger en aplat : la confirmation d'un geste irréversible, qui ne doit pas se lire comme « Annuler ». */
  readonly filled?: boolean;
  /** Le nom accessible quand le texte visible ne le dit pas assez. */
  readonly label?: string;
  readonly popup?: 'dialog';
  readonly onClick?: () => void;
  readonly data?: Readonly<Record<`data-${string}`, string>>;
  readonly children: ReactNode;
}) {
  const palette = filled && tone === 'danger' ? DANGER_FILLED : TONE_STYLE[tone];
  const inactive = disabled || busy;
  return (
    <button
      {...data}
      type={type}
      disabled={inactive}
      aria-busy={busy}
      {...(label === undefined ? {} : { 'aria-label': label })}
      {...(popup === undefined ? {} : { 'aria-haspopup': popup })}
      {...(onClick === undefined ? {} : { onClick })}
      className={['btn-press inline-flex items-center justify-center gap-2', SIZE[size].className, 'text-body font-semibold', busy ? 'cursor-progress' : 'disabled:cursor-not-allowed', disabled && !busy ? 'opacity-45' : '', FOCUS, palette.className].filter(Boolean).join(' ')}
      style={{ ...palette.style, minHeight: SIZE[size].height, ...(size === 'icon' ? { width: SIZE.icon.height } : {}), outlineColor: BRAND, ...(wrap ? WRAP : {}) }}
    >
      {busy ? (
        <span data-admin-button-progress aria-hidden="true" className="inline-flex">
          <MeeshyProgressRing progress={null} label={null} diameter={16} tint={{ solid: 'currentColor' }} />
        </span>
      ) : null}
      {children}
    </button>
  );
}
