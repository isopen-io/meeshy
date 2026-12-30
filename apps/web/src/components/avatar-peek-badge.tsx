import { useEffect, useRef, useState, type CSSProperties } from 'react';

import { resolveAvatarAdornments } from '@meeshy/shared/utils/avatar-adornments';
import { ringRadius } from '@/lib/view/ring-radius';

/**
 * **👀 SUR L'AVATAR D'UNE CONVERSATION** (#26258) — quelqu'un la regarde sans
 * l'ouvrir. En haut, du côté de la FIN de lecture (`insetInlineStart` : la
 * batterie et le téléphone tiennent l'autre côté, en arabe aussi), à la cote de
 * la loi partagée. Dessinée, jamais écrite ; la ligne la dit (`PeekSpoken`).
 *
 * Elle apparaît et part comme le point de présence (`avatar.css`), immobile au
 * premier rendu ; `prefers-reduced-motion` retire le mouvement, jamais le signe.
 */
export const PEEK_GLYPH = '👀';
const LEAVE_MS = 220;

export function AvatarPeekBadge({ shown, size, outerRadius }: { readonly shown: boolean; readonly size: number; readonly outerRadius?: number | undefined }) {
  const { peek, rim } = resolveAvatarAdornments({ nominal: size, ...ringRadius(outerRadius) });
  const rendered = useRef(shown);
  const moved = useRef(false);
  const settled = useRef(false);
  const [leaving, setLeaving] = useState(false);
  if (rendered.current !== shown) {
    rendered.current = shown;
    moved.current = true;
  }
  useEffect(() => {
    if (!settled.current) {
      settled.current = true;
      return undefined;
    }
    setLeaving(!shown);
    if (shown) return undefined;
    const timer = setTimeout(() => setLeaving(false), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  if (!peek.drawn || (!shown && !leaving)) return null;
  const { diameter, glyph, center } = peek;
  const style: CSSProperties = {
    top: center.y - diameter / 2,
    insetInlineStart: center.x - diameter / 2,
    width: diameter,
    height: diameter,
    fontSize: glyph,
    backgroundColor: 'var(--ios-surface)',
    boxShadow: `0 0 0 ${rim}px var(--ios-surface)`,
  };
  const motion = shown ? (moved.current ? ' presence-dot-enter' : '') : ' presence-dot-leave';
  return (
    <span
      key={shown ? 'shown' : 'leaving'}
      {...(shown ? { 'data-avatar-peek': '' } : { 'data-avatar-peek-leaving': '' })}
      data-drawn-glyph={PEEK_GLYPH}
      aria-hidden="true"
      className={`pointer-events-none absolute grid place-items-center rounded-full leading-none${motion}`}
      style={style}
    />
  );
}
