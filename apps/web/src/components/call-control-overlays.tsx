import { useEffect, useRef } from 'react';
import { useStore } from 'zustand/react';

import { controlNoticeText, noticeRole } from '@/lib/calls/call-control-text';
import { callNoticeStore, callReactionStore, dismissNotice, REACTION_LIFETIME_MS, type CallNoticeState, type CallReactionBurst } from '@/lib/calls/call-control-state';
import type { PostPlaque } from '@/lib/calls/call-plaque-store';
import { callTranscriptionAskStore, takeTranscriptionAsk } from '@/lib/calls/call-transcription-ask';
import { TRANSCRIPTION_PERMISSION_PLAQUE_ID, TRANSCRIPTION_PERMISSION_SYMBOL } from '@/lib/calls/call-transcription-permission';
import { callLiveFrameStore, type LiveFramePeerRelease } from '@/lib/calls/call-live-frame-store';
import { translateCallControls as t } from '@/lib/i18n-call-controls-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { appSettingsOpener } from '@/lib/view/settings-recovery';

/**
 * **CE QUE LES CONTRÔLES D'UN APPEL MONTRENT PAR-DESSUS LA SCÈNE** (#8439,
 * #8438, #8433) — les réactions qui montent et s'effacent, et le mot bref d'un
 * contrôle (« Nadia a coupé votre micro », « Impossible d'inviter Bruno »).
 *
 * Une réaction monte, grossit puis s'efface en `REACTION_LIFETIME_MS` ; sous
 * `prefers-reduced-motion`, elle apparaît et s'efface sur place. Le nombre
 * affiché à la fois est borné par le magasin (`REACTION_MAX_SHOWN`). Chacune
 * est dite au lecteur d'écran (« Nadia a réagi 👍 ») par une région polie.
 * Le mot d'un contrôle passe par la plaque de la pilule (`call-plaque.ts`, #24219) et s'efface seul après 4 s. Le cadre partagé que
 * l'autre relâche (#18367) se dit aussi, poliment et sans rien montrer, comme
 * l'annonce de VoiceOver sur iOS : « Awa a retiré le cadre ». Une caméra refusée
 * porte « Réglages » dans la coque Android (#10862) : deux refus y suffisent
 * pour qu'elle ne se redemande plus (`appSettingsOpener`, nul sur le web).
 *
 * Chunk à part (`budgets.json` › `call_control_feedback`), posé par
 * `call-control-slots.tsx` ; il n'importe rien de `call_overlay`.
 */

const KEYFRAMES = `@keyframes call-reaction-rise{0%{opacity:0;transform:translate(-50%,0) scale(.6)}12%{opacity:1;transform:translate(-50%,-4vh) scale(1.25)}70%{opacity:1}100%{opacity:0;transform:translate(-50%,-38vh) scale(1.05)}}@keyframes call-reaction-fade{0%{opacity:0}15%{opacity:1}75%{opacity:1}100%{opacity:0}}[data-call-reaction]{animation:call-reaction-rise ${REACTION_LIFETIME_MS}ms ease-out forwards}@media (prefers-reduced-motion:reduce){[data-call-reaction]{--reduced-fade:${REACTION_LIFETIME_MS}ms;animation-name:call-reaction-fade;transform:translate(-50%,-12vh)}}`;

type NameOf = (userId: string) => string | null;

const spoken = (language: InterfaceLanguage, burst: CallReactionBurst, nameOf: NameOf): string =>
  burst.userId === null ? t(language, 'callControls.react.mine', { emoji: burst.emoji }) : t(language, 'callControls.react.from', { name: nameOf(burst.userId) ?? t(language, 'callControls.someone'), emoji: burst.emoji });

export function CallReactionBursts({ language, nameOf }: { readonly language: InterfaceLanguage; readonly nameOf: NameOf }) {
  const bursts = useStore(callReactionStore, (state) => state.bursts);
  const latest = bursts.at(-1);
  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden" data-call-reactions="">
      <style>{KEYFRAMES}</style>
      {bursts.map((burst) => (
        <div key={burst.id} aria-hidden className="absolute bottom-[28%] flex flex-col items-center gap-1" style={{ left: `${burst.lane * 100}%` }} data-call-reaction={burst.emoji}>
          <span className="text-[3.5rem] leading-none drop-shadow-lg">{burst.emoji}</span>
          <span className="glass-call max-w-[8rem] truncate rounded-full px-2 py-0.5 text-mini font-semibold text-on-media">
            {burst.userId === null ? t(language, 'callControls.people.you') : (nameOf(burst.userId) ?? t(language, 'callControls.someone'))}
          </span>
        </div>
      ))}
      <p className="sr-only" role="status" aria-live="polite">
        {latest === undefined ? '' : spoken(language, latest, nameOf)}
      </p>
    </div>
  );
}

/** L'identifiant des mots d'un contrôle : une seule plaque `controls.notice`, la suivante remplace la précédente (`CallPlaque.noticeId` d'iOS). */
export const CONTROL_NOTICE_PLAQUE_ID = 'controls.notice';

/**
 * Le mot d'un contrôle n'a plus de pilule à lui : il passe par LA PLAQUE de la barre du bas (#24219), une annonce
 * qui part seule. Ce composant ne dessine rien — il pose la plaque et libère le mot. Une caméra refusée porte
 * « Réglages » quand la coque Android le permet : la plaque devient une demande (« Réglages » · « Fermer »). Hors
 * d'un appel en cours, la pilule n'existe pas : le mot est libéré sans être rangé, il ressortirait à l'appel suivant.
 */
export function CallControlToast({ language, nameOf, live, post }: { readonly language: InterfaceLanguage; readonly nameOf: NameOf; readonly live: boolean; readonly post: PostPlaque }) {
  const latest = useRef({ language, nameOf, live, post });
  latest.current = { language, nameOf, live, post };
  useEffect(() => {
    const speak = ({ notice }: CallNoticeState) => {
      if (notice === null) return;
      const { language: lang, nameOf: name, live: shown, post: postPlaque } = latest.current;
      if (!shown) return dismissNotice(callNoticeStore);
      const text = controlNoticeText(lang, notice, name);
      const openSettings = notice.kind === 'camera-failed' && notice.failure === 'permission' ? appSettingsOpener() : null;
      if (openSettings === null) postPlaque({ id: CONTROL_NOTICE_PLAQUE_ID, text, what: { kind: 'announcement' }, urgent: noticeRole(notice) === 'alert' });
      else postPlaque({ id: CONTROL_NOTICE_PLAQUE_ID, text, what: { kind: 'request', accept: t(lang, 'callControls.camera.settings'), decline: t(lang, 'callControls.close') }, urgent: true }, (accepted) => (accepted ? openSettings() : undefined));
      dismissNotice(callNoticeStore);
    };
    speak(callNoticeStore.getState());
    return callNoticeStore.subscribe(speak);
  }, []);
  return null;
}

/**
 * La demande de transcrire MA voix (#24380) passe par LA PLAQUE quand seul l'autre lit les sous-titres : le
 * contrôleur des sous-titres la dépose (`call-transcription-ask.ts`), ce composant la pose dans la langue du lecteur
 * (« Transcrire » · « Pas maintenant ») et lui rend la réponse. Il ne dessine rien.
 */
export function CallTranscriptionAsk({ language, live, post }: { readonly language: InterfaceLanguage; readonly live: boolean; readonly post: PostPlaque }) {
  const latest = useRef({ language, live, post });
  latest.current = { language, live, post };
  useEffect(() => {
    const speak = () => {
      const { language: lang, live: shown, post: postPlaque } = latest.current;
      if (!shown) return;
      const ask = takeTranscriptionAsk();
      if (ask === null) return;
      postPlaque(
        {
          id: TRANSCRIPTION_PERMISSION_PLAQUE_ID,
          text: t(lang, 'callControls.transcription.permission.peer'),
          symbol: TRANSCRIPTION_PERMISSION_SYMBOL,
          what: { kind: 'request', accept: t(lang, 'callControls.transcription.permission.accept'), decline: t(lang, 'callControls.transcription.permission.decline') },
        },
        ask.answer,
      );
    };
    speak();
    return callTranscriptionAskStore.subscribe(speak);
  }, [live]);
  return null;
}

const releasedText = (language: InterfaceLanguage, released: LiveFramePeerRelease | null): string => {
  if (released === null) return '';
  return released.from === null ? t(language, 'callControls.liveFrame.peerReleased.anonymous') : t(language, 'callControls.liveFrame.peerReleased', { name: released.from });
};

/** Posée tant que l'appel vit, AVANT le retrait : une région qui naît avec son texte n'est pas lue par tous les lecteurs d'écran. */
function CallLiveFrameReleaseNotice({ language }: { readonly language: InterfaceLanguage }) {
  const released = useStore(callLiveFrameStore, (state) => state.peerReleased);
  return (
    <p className="sr-only" role="status" aria-live="polite" data-call-live-frame-released="">
      {releasedText(language, released)}
    </p>
  );
}

/** `post` est REMIS par la pilule (`call-control-slots.tsx`) : le magasin de la plaque vit dans `call_overlay`, que ce chunk n'importe pas. */
export function CallControlFeedback({ language, nameOf, live, post }: { readonly language: InterfaceLanguage; readonly nameOf: NameOf; readonly live: boolean; readonly post: PostPlaque }) {
  return (
    <>
      {live ? <CallReactionBursts language={language} nameOf={nameOf} /> : null}
      {live ? <CallLiveFrameReleaseNotice language={language} /> : null}
      <CallControlToast language={language} nameOf={nameOf} live={live} post={post} />
      <CallTranscriptionAsk language={language} live={live} post={post} />
    </>
  );
}
