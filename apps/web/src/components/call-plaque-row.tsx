import '@/styles/call-button-press.css';
import { useEffect } from 'react';

import type { CallPlaque } from '@/lib/calls/call-plaque';
import { translateCallControls as t } from '@/lib/i18n-call-controls-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **LA PLAQUE, DESSINÉE DANS LE VERRE DE LA PILULE** (#24219 ; `CallPlaqueRow` d'iOS, #24192, #24255) — ce que
 * l'appel dit ou demande, au-dessus des boutons, aux marges de la bande des sous-titres. Une annonce se ferme
 * seule au bout de 4 s (ou par ✕) ; une demande offre ses deux réponses et attend ; une attente n'offre qu'
 * « Annuler », sur la même ligne que ses mots. Le verre grandit avec elle (le moteur de la pilule suit sa
 * hauteur) et les mots y paraissent en fondu — posé d'un coup sous « Réduire les animations ».
 *
 * Chunk à part (`budgets.json` › `call_plaque`), chargé quand une première plaque est posée : ni la première
 * peinture ni le moteur ne le portent. Le lecteur d'écran n'entend pas cette rangée mais la région polie de
 * `call-plaque-slot.tsx`, posée AVANT elle (une région qui naît avec son texte n'est pas lue partout).
 */

const KEYFRAMES = '@keyframes call-plaque-in{from{opacity:0}to{opacity:1}}[data-call-plaque-words]{animation:call-plaque-in 220ms ease-out both}@media (prefers-reduced-motion:reduce){[data-call-plaque-words]{animation:none}}';

type Props = {
  readonly plaque: CallPlaque;
  /** `plaqueAutoDismissMs`, REMIS par la place (`call-plaque-slot.tsx`) : ce chunk n'importe rien de `call_overlay`, où vit la loi. */
  readonly autoDismissMs: number | null;
  /** La pose qui a mis CETTE plaque là : reposée, une annonce repart pour ses 4 s ; une autre posée derrière ne la relance pas. */
  readonly posted: number;
  readonly language: InterfaceLanguage;
  readonly onAnswer: (accepted: boolean) => void;
  readonly onDismiss: () => void;
};

function Chip({ title, accent, onPress, data }: { readonly title: string; readonly accent: boolean; readonly onPress: () => void; readonly data: string }) {
  return (
    <button type="button" onClick={onPress} className="call-button-press inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center" data-call-plaque-action={data}>
      <span className={`${accent ? 'bg-on-media text-[var(--ios-indigo-950)]' : 'glass-call-disc text-on-media'} inline-flex h-[26px] items-center whitespace-nowrap rounded-full px-3 text-check font-semibold`}>{title}</span>
    </button>
  );
}

/** `captions.bubble` (iOS) : une bulle de dialogue à deux lignes de sous-titre ; `record.circle` : le point dans son anneau ; un autre nom reste un glyphe de texte. */
function PlaqueSymbol({ symbol }: { readonly symbol: string | null | undefined }) {
  if (symbol === undefined || symbol === null) return null;
  if (symbol === 'record.circle') {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" className="me-1.5 inline-block align-[-2px]" data-call-plaque-symbol={symbol}>
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <circle cx="12" cy="12" r="4.5" fill="currentColor" />
      </svg>
    );
  }
  if (symbol !== 'captions.bubble') return <span aria-hidden="true">{symbol} </span>;
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="me-1.5 inline-block align-[-2px]" data-call-plaque-symbol={symbol}>
      <path d="M4 5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9l-4 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" />
      <path d="M7 9.5h5M14 9.5h3M7 12.5h3M12 12.5h5" />
    </svg>
  );
}

export function CallPlaqueRow({ plaque, autoDismissMs: delay, posted, language, onAnswer, onDismiss }: Props) {
  useEffect(() => {
    if (delay === null) return undefined;
    const timer = setTimeout(onDismiss, delay);
    return () => clearTimeout(timer);
  }, [plaque.id, plaque.text, posted, delay]);
  const { what } = plaque;
  return (
    <div className="flex flex-col items-end ps-4 pe-2 py-1.5" role="group" aria-label={what.kind === 'announcement' ? undefined : plaque.text} data-call-plaque={plaque.id} data-call-plaque-kind={what.kind}>
      <style>{KEYFRAMES}</style>
      <div className="flex w-full items-center gap-2">
        <p className="min-w-0 flex-1 py-1 text-start text-mini font-medium text-on-media" aria-hidden={what.kind === 'announcement' ? true : undefined} data-call-plaque-words="">
          <PlaqueSymbol symbol={plaque.symbol} />
          {plaque.text}
        </p>
        {what.kind === 'waiting' ? <Chip title={what.cancel} accent={false} onPress={() => onAnswer(false)} data="cancel" /> : null}
        {what.kind === 'announcement' ? (
          <button type="button" onClick={onDismiss} aria-label={t(language, 'callControls.close')} className="call-button-press grid size-11 shrink-0 place-items-center rounded-full text-on-media" data-call-plaque-action="close">
            <span aria-hidden="true">×</span>
          </button>
        ) : null}
      </div>
      {what.kind === 'request' ? (
        <div className="flex gap-2">
          <Chip title={what.decline} accent={false} onPress={() => onAnswer(false)} data="decline" />
          <Chip title={what.accept} accent onPress={() => onAnswer(true)} data="accept" />
        </div>
      ) : null}
    </div>
  );
}
