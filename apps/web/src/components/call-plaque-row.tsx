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
    <button type="button" onClick={onPress} className="call-button-press grid min-h-11 place-items-center" data-call-plaque-action={data}>
      <span className={`${accent ? 'bg-on-media text-[var(--ios-indigo-950)]' : 'glass-call-disc text-on-media'} rounded-full px-3 py-1 text-mini font-semibold`}>{title}</span>
    </button>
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
          {plaque.symbol === undefined || plaque.symbol === null ? null : <span aria-hidden="true">{plaque.symbol} </span>}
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
