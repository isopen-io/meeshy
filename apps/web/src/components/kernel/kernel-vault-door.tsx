import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';

import '@/styles/kernel-vault.css';

import { GlyphSvg } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { KERNEL_SHELVES } from '@/lib/kernel/kernel-kept';
import { KERNEL_FOLDER_ORDER } from '@/lib/kernel/kernel-wire';

import { CATEGORY_GLYPHS, CATEGORY_TINTS, useKeepsMessages, useKernelText } from './kernel-parts';

type Stage = 'closed' | 'checking' | 'opening';

/** Le code vient d'être accepté, rien n'est encore lu : mêmes mesures que `KernelVaultDoor` d'iOS. */
const AJAR = 0.18;
const LEAVE_MS = 450;
const SAID_MS = 2_000;

/**
 * Le dessin de `KernelVaultArt` (iOS) : quatre cases derrière une porte, et une pastille à leur croisement pour ce qui se
 * garde entier ou par son lien. Il ne se dit jamais, son état se dit à côté.
 */
function VaultArt({ stage, openness = 0 }: { readonly stage: Stage; readonly openness?: number }) {
  const keepsMessages = useKeepsMessages();
  return (
    <span aria-hidden="true" dir="ltr" className="kernel-vault" data-kernel-vault={stage} style={{ '--openness': openness } as CSSProperties}>
      {KERNEL_FOLDER_ORDER.map((category) => (
        <span key={category} className="kernel-vault-slot" data-folder={category} style={{ backgroundColor: CATEGORY_TINTS[category] }}>
          <GlyphSvg glyph={CATEGORY_GLYPHS[category]} />
        </span>
      ))}
      {!keepsMessages ? null : KERNEL_SHELVES.map((shelf) => (
        <span key={shelf} className="kernel-vault-disc" data-shelf={shelf} style={{ backgroundColor: CATEGORY_TINTS[shelf] }}>
          <GlyphSvg glyph={CATEGORY_GLYPHS[shelf]} />
        </span>
      ))}
      <span className="kernel-vault-leaf">
        <span className="kernel-vault-lock">
          <GlyphSvg glyph={GLYPHS.lock} />
        </span>
      </span>
    </span>
  );
}

/** Fermé au-dessus du code, tant que le serveur ne l'a pas accepté ; un refus le secoue. */
export function KernelVaultDoor({ checking, refusals }: { readonly checking: boolean; readonly refusals: number }) {
  const text = useKernelText();
  return (
    <div className="kernel-vault-door">
      <span className="sr-only">{text.say(checking ? 'kernel.vault.checking' : 'kernel.vault.closed')}</span>
      <div key={refusals} className={refusals > 0 ? 'kernel-refused' : undefined}>
        <VaultArt stage={checking ? 'checking' : 'closed'} />
      </div>
    </div>
  );
}

/** Le code est accepté et ce qu'on ajoute part : la porte reste entrouverte. */
export const KernelVaultAjar = () => <VaultArt stage="opening" openness={AJAR} />;

/**
 * La porte suit les dossiers qui se lisent (`part`, de 0 à 1), puis finit de s'ouvrir PAR-DESSUS ce qu'elle révèle : déjà
 * affiché, déjà sous le doigt. Elle ne retient rien.
 */
export function KernelVaultReveal({ part, className, children }: { readonly part: number; readonly className: string; readonly children: ReactNode }) {
  const [isOver, setIsOver] = useState(part === 1);
  const isLeaving = part === 1 && !isOver;
  useEffect(() => {
    if (!isLeaving) return;
    const timer = setTimeout(() => setIsOver(true), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [isLeaving]);
  return (
    <div className={`relative ${className}`}>
      {isOver ? null : (
        <div className="kernel-vault-reveal" data-leaving={isLeaving ? '' : undefined} style={{ '--leave': `${LEAVE_MS}ms` } as CSSProperties}>
          <VaultArt stage="opening" openness={AJAR + (1 - AJAR) * part} />
        </div>
      )}
      {children}
    </div>
  );
}

/** Dit une fois, à chaque code accepté. La région est là avant : née avec son texte, elle se tairait. */
export function KernelVaultNews({ accepted }: { readonly accepted: number }) {
  const text = useKernelText();
  const [said, setSaid] = useState(accepted);
  useEffect(() => {
    if (said === accepted) return;
    const timer = setTimeout(() => setSaid(accepted), SAID_MS);
    return () => clearTimeout(timer);
  }, [said, accepted]);
  return (
    <p role="status" className="sr-only">
      {said === accepted ? null : text.say('kernel.vault.opening')}
    </p>
  );
}
