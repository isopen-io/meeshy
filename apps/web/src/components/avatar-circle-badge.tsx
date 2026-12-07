import type { RelationLevel } from '@meeshy/shared/types/relation';
import { AVATAR_ADORNMENT_LAW, resolveAvatarAdornments } from '@meeshy/shared/utils/avatar-adornments';

/**
 * **LA PASTILLE DE CERCLE D'UN AVATAR** (spec 2026-12-06 § 3, iso `AvatarCircleBadge` du SDK iOS, #20178) — une
 * personne de mes cercles porte, EN BAS À GAUCHE de son avatar, posée par-dessus, l'icône de son cercle ; la présence
 * garde le bas à droite, la batterie le haut à gauche. Pure, sans hook : `Avatar` est appelé comme une fonction par
 * des témoins. Toujours `aria-hidden` : l'avatar dit le cercle avec le nom.
 */

export type AvatarCircle = { readonly level: RelationLevel; readonly icon: string; readonly spoken: string };

/** Sous ce diamètre d'avatar, l'icône ne se lit plus : la pastille ne se peint pas. */
export const AVATAR_CIRCLE_MIN_SIZE = AVATAR_ADORNMENT_LAW.circle.minAvatar;

/** Une pastille, jamais un médaillon : la loi partagée la borne (#22621). */
export const avatarCircleDiameter = (size: number): number => resolveAvatarAdornments({ nominal: size }).circle.diameter;

/**
 * Le miroir du point de présence : posé sur le visage, à 45° en bas à GAUCHE. Sa taille suit la taille DEMANDÉE
 * (`nominal`), son ancre le visage peint (`size`).
 */
export function AvatarCircleBadge({ circle, size, nominal = size }: { readonly circle: AvatarCircle; readonly size: number; readonly nominal?: number }) {
  const { circle: badge, rim } = resolveAvatarAdornments({ nominal, face: size });
  if (!badge.drawn) return null;
  const diameter = badge.diameter;
  const top = badge.center.y - diameter / 2;
  const left = badge.center.x - diameter / 2;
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
        fontSize: badge.glyph,
        backgroundColor: 'var(--color-ios-brand)',
        boxShadow: `0 0 0 ${rim}px var(--ios-surface)`,
      }}
    >
      {circle.icon}
    </span>
  );
}
