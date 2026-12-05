import '@/styles/kit-motion.css';
import type { ReactNode } from 'react';

import { PeerAvatar } from '@/components/peer-avatar';
import { personTint } from '@/lib/calls/call-speaker-color';
import { initialsOf } from '@/lib/view/conversation';

/** L'anneau « ça sonne » (`IncomingCallView` d'iOS) : le pouls du kit, arrêté sous mouvement réduit par `--motion-pulse-play`. */
const RINGING_HALO = {
  background: 'var(--color-media-fill)',
  animation: 'kit-motion-pulse var(--motion-pulse-duration) var(--motion-pulse) infinite',
  animationPlayState: 'var(--motion-pulse-play)',
} as const;

/**
 * LE PORTRAIT D'UNE PERSONNE DANS L'APPEL — et sa présence SERVIE (#10956,
 * D-60 levée par #10955) : `presenceKey` est REQUIS, même `undefined` (mon
 * portrait, un groupe), pour que chaque hôte DISE de qui il s'agit. Sans teinte donnée, la couleur de la personne
 * qu'il dit (loi 18.2, `personTint`), jamais celle de son seul nom.
 */
export function Portrait({ name, avatar, size, pulse, presenceKey, tint, children }: { readonly name: string; readonly avatar: string | null; readonly size: number; readonly pulse: boolean; readonly presenceKey: string | undefined; readonly tint?: string | undefined; readonly children?: ReactNode }) {
  return (
    <div className="relative grid place-items-center" style={{ width: size + 24, height: size + 24 }}>
      {pulse ? <span aria-hidden className="absolute inset-0 rounded-full" style={RINGING_HALO} /> : null}
      {children}
      <PeerAvatar presenceKey={presenceKey} initials={initialsOf(name)} color={tint ?? personTint(presenceKey, name)} size={size} {...(avatar === null ? {} : { src: avatar })} />
    </div>
  );
}
