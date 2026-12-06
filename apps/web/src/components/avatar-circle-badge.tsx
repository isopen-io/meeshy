import type { RelationLevel } from '@meeshy/shared/types/relation';

/**
 * **LA PASTILLE DE CERCLE D'UN AVATAR** (spec 2026-12-06 § 3, iso `AvatarCircleBadge` du SDK iOS, #20178) — une
 * personne de mes cercles porte, EN BAS À GAUCHE de son avatar, posée par-dessus, l'icône de son cercle ; la présence
 * garde le bas à droite, la batterie le haut à gauche. Pure, sans hook : `Avatar` est appelé comme une fonction par
 * des témoins. Toujours `aria-hidden` : l'avatar dit le cercle avec le nom.
 */

export type AvatarCircle = { readonly level: RelationLevel; readonly icon: string; readonly spoken: string };

/** Sous ce diamètre d'avatar, l'icône ne se lit plus : la pastille ne se peint pas. */
export const AVATAR_CIRCLE_MIN_SIZE = 28;
const RATIO = 0.32;
const MIN_DIAMETER = 14;
/** Une pastille, jamais un médaillon : sur le grand avatar d'une fiche, elle s'arrête là. */
const MAX_DIAMETER = 30;

export const avatarCircleDiameter = (size: number): number => Math.min(MAX_DIAMETER, Math.max(MIN_DIAMETER, size * RATIO));

/** Le miroir du point de présence : posé sur le contour, à 45° en bas à GAUCHE. */
export function AvatarCircleBadge({ circle, size }: { readonly circle: AvatarCircle; readonly size: number }) {
  if (size < AVATAR_CIRCLE_MIN_SIZE) return null;
  const diameter = avatarCircleDiameter(size);
  const top = size * 0.8536 - diameter / 2;
  const left = size * 0.1464 - diameter / 2;
  return (
    <span
      data-avatar-circle={circle.level}
      aria-hidden="true"
      className="pointer-events-none absolute grid place-items-center rounded-full leading-none"
      style={{
        top,
        left,
        width: diameter,
        height: diameter,
        fontSize: diameter * 0.56,
        backgroundColor: 'var(--color-ios-brand)',
        boxShadow: '0 0 0 2px var(--ios-surface)',
      }}
    >
      {circle.icon}
    </span>
  );
}
