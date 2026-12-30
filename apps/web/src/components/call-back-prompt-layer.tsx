import '@/styles/call-button-press.css';
import type { CSSProperties } from 'react';
import { useStore } from 'zustand/react';

import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { callActions } from '@/lib/calls/call-actions';
import { identifyCallBack } from '@/lib/calls/call-back-intent';
import { callBackPromptStore } from '@/lib/calls/call-back-prompt';
import { callIdentityStore, type CallIdentity } from '@/lib/calls/call-notice';
import type { StartCallRequest } from '@/lib/calls/engine';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { layerMotion, useLayerPresence } from '@/lib/view/dialog-exit';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';

/**
 * **« APPELER » DANS UN ONGLET OUVERT À FROID** (#8199) — chunk à part, monté
 * par `call-layer.tsx` quand un rappel attend son geste. Le navigateur bloque
 * le son d'un onglet que personne n'a touché : l'appel partirait muet. Le
 * toucher « Appeler » compose DANS le geste, ce qui débloque la sonnerie et la
 * voix ; « Annuler » oublie le rappel. Sur le verre du kit (loi 18.1, #18223), comme l'appel réduit.
 * L'identité se relit À CHAQUE RENDU, depuis le registre que l'en-tête du fil
 * tient : une adresse ne porte plus ni nom ni groupe (#18907), et à froid le
 * fil se charge souvent après que l'invite s'est posée. Tant qu'aucun nom n'est
 * connu, l'invite ne s'offre pas — un appel de groupe composé en tête-à-tête
 * se terminerait au premier départ.
 */

/** Le vert de « Répondre » et son encre sombre, ceux du disque Accepter du kit : le blanc n'y tenait que 1,9:1 (#8935). */
const ANSWER = { background: 'var(--ios-success)', color: 'var(--ios-indigo-950)' };

export type CallBackPromptPanelProps = {
  readonly request: StartCallRequest;
  readonly language: InterfaceLanguage;
  readonly onCall: () => void;
  readonly onCancel: () => void;
  readonly leaving?: boolean;
};

export function CallBackPromptPanel({ request, language, onCall, onCancel, leaving = false }: CallBackPromptPanelProps) {
  const video = request.media === 'video';
  const question =
    request.title === ''
      ? translate(language, video ? 'call.action.video' : 'call.action.audio')
      : translate(language, video ? 'callBackPrompt.video' : 'callBackPrompt.audio', { name: request.title });
  return (
    <MeeshyGlass
      role="alertdialog"
      aria-label={question}
      density="dense"
      className="fixed inset-x-3 z-[210] mx-auto flex max-w-md items-center gap-3 rounded-card p-3"
      {...layerMotion(leaving, { '--layer-shift': '0 -8px', color: 'var(--color-on-media)', top: 'calc(env(safe-area-inset-top) + 3.75rem)' } as CSSProperties)}
      data-call-back-prompt={request.media}
    >
      <p className="min-w-0 flex-1 truncate text-body font-semibold">{question}</p>
      <button type="button" onClick={onCancel} className="call-button-press min-h-11 rounded-full px-3 text-body font-semibold" data-call-back-prompt-action="cancel">
        {translate(language, 'callBackPrompt.cancel')}
      </button>
      <button
        type="button"
        onClick={onCall}
        className="call-button-press min-h-11 rounded-full px-3 text-body font-semibold"
        style={ANSWER}
        data-call-back-prompt-action="call"
      >
        {translate(language, 'callBackPrompt.call')}
      </button>
    </MeeshyGlass>
  );
}

const NO_IDENTITY: CallIdentity = { title: '', avatar: null, isGroup: false };

export default function CallBackPromptLayer() {
  const request = useStore(callBackPromptStore, (state) => state.request);
  const known = useStore(callIdentityStore, (state) => (request === null ? undefined : state.byConversation[request.conversationId]));
  const identified = request === null ? null : identifyCallBack(request, known ?? NO_IDENTITY);
  const asked = identified === null || identified.title === '' ? null : identified;
  const { value: shown, leaving } = useLayerPresence(asked);
  const forget = () => callBackPromptStore.setState({ request: null });
  useBackDismiss(forget, { held: true, escape: true, active: asked !== null });
  if (shown === null) return null;
  return (
    <CallBackPromptPanel
      request={shown}
      leaving={leaving}
      language={currentInterfaceLanguage()}
      onCall={() => {
        forget();
        callActions.start(shown);
      }}
      onCancel={forget}
    />
  );
}
