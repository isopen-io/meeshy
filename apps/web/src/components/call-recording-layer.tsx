import '@/styles/call-button-press.css';
import { lazy, Suspense, useEffect, useRef, type CSSProperties } from 'react';
import { useStore } from 'zustand/react';

import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { callChromeStore } from '@/lib/calls/call-chrome-store';
import { plaqueAutoDismissMs, type CallPlaque } from '@/lib/calls/call-plaque';
import { answerPlaque, callPlaqueStore, dismissPlaque, postPlaque } from '@/lib/calls/call-plaque-store';
import { bindCallRecordingAwayInBrowser } from '@/lib/calls/call-recording-away-live';
import { callRecording } from '@/lib/calls/call-recording-live';
import { RECORDING_PLAQUE_IDS, recordingConsentPlaque, recordingNoticePlaque, recordingWaitingPlaque } from '@/lib/calls/call-recording-plaques';
import type { CallRecordingState } from '@/lib/calls/call-recording';
import { callRecordingStore } from '@/lib/calls/call-recording-store';
import { callStore } from '@/lib/calls/call-store';
import { topBannersAbove } from '@/lib/calls/call-top-banners';
import { HeldSwap, useFollowInline, useFollowPlace, useStowFade } from '@/lib/calls/use-pill-motion';
import { translateCallRecording as translate } from '@/lib/i18n-call-recording-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { impact } from '@/lib/view/haptics';

/**
 * **CE QUE CHACUN VOIT D'UN ENREGISTREMENT D'APPEL** (#8064 ; #24229) — chunk à part, monté par
 * `call-stage-layer.tsx` seulement quand une demande, un enregistrement ou un mot de fin existe.
 *
 * **La question, l'attente et les avis passent par LA PLAQUE de la barre du bas** (`CallRecordingPlaques`
 * et `CallRecordingPlaqueBridge` d'iOS) : cette couche les pose dans la file, qui les dédoublonne et les
 * retire quand ils ne se posent plus. Quand aucune pilule ne peut les montrer (appel réduit, fini, ou
 * chrome rangé), la même rangée paraît dans une feuille au bas de l'écran (`CallRecordingConsentAway`
 * d'iOS) : la question n'est jamais perdue, et ne rien répondre n'enregistre rien.
 *
 * Seul reste en haut l'indicateur PERSISTANT « Enregistrement en cours », posé chez tous tant que ça
 * enregistre (chacun peut l'arrêter : retirer son accord), en verre partagé ; il se range avec l'en-tête.
 */

const CallPlaqueRow = lazy(() => import('./call-plaque-row').then((module) => ({ default: module.CallPlaqueRow })));

const RECORD_RED = 'var(--ios-error-strong)';

const RECORDING_IDS: ReadonlySet<string> = new Set(Object.values(RECORDING_PLAQUE_IDS));

/** Sous l'en-tête, et sous les bandeaux que la pile pose avant lui (`call-top-banners.ts`, P16.7) : le partage d'écran. */
const topOf = (offset: number): string => `calc(env(safe-area-inset-top) + 3.75rem + ${offset}px)`;

/** Le point rouge de la planche : il bat tant que ça enregistre. */
const RecordingDot = () => <span aria-hidden className="size-2.5 shrink-0 animate-pulse rounded-full" style={{ background: RECORD_RED }} />;

/**
 * LA CAPSULE (R3) — « Enregistrement en cours » : le bouton dit « Arrêter », blanc plein au texte rouge comme
 * celui du bandeau de partage, 44 px de cible. Elle se range avec le reste de l'appel quand un toucher range
 * tout, ou qu'un mode a masqué l'en-tête (G1.1, R3.6, #17551) : elle repart vers le haut comme lui, et revient
 * avec lui (`call-motion.css`, `call-chrome-store.ts`). Sa place suit sa case de la pile en glissant quand un
 * bandeau arrive ou repart (S2.6).
 */
function StatusCapsule({ language, stowed, offset, reserveEnd, onStop }: { readonly language: InterfaceLanguage; readonly stowed: boolean; readonly offset: number; readonly reserveEnd: number; readonly onStop: () => void }) {
  const node = useRef<HTMLDivElement>(null);
  useStowFade(node, stowed);
  useFollowPlace(node, offset);
  useFollowInline(node, reserveEnd);
  return (
    <div ref={node} role="status" aria-hidden={stowed ? true : undefined} style={{ '--stow-clearance': '3.75rem' } as CSSProperties} data-call-stow="top" data-call-stowed={stowed ? '' : undefined} data-call-recording-indicator="recording">
      <MeeshyGlass density="dense" className="flex items-center gap-2 rounded-full py-1 ps-4 pe-1 text-body text-on-media">
        <RecordingDot />
        <span className="font-semibold">{translate(language, 'callRecording.active')}</span>
        <button
          type="button"
          onClick={() => {
            impact('medium');
            onStop();
          }}
          aria-label={translate(language, 'callRecording.stop')}
          className="call-button-press min-h-11 shrink-0 whitespace-nowrap rounded-full px-4 text-body font-bold"
          style={{ background: 'var(--color-on-media)', color: 'var(--ios-error-dark)' }}
          data-call-recording-stop=""
        >
          {translate(language, 'callRecording.stopShort')}
        </button>
      </MeeshyGlass>
    </div>
  );
}

type Plaques = { readonly consent: CallPlaque | null; readonly waiting: CallPlaque | null; readonly notice: CallPlaque | null };

type Gestures = { readonly onAnswer: (accepted: boolean) => void; readonly onStop: () => void; readonly onDismiss: () => void };

/** Pose une demande tant qu'elle se pose, avec sa réponse ; l'en retire quand elle ne se pose plus, ou quand la couche part. */
function usePostedPlaque(plaque: CallPlaque | null, key: string, onAnswer: (accepted: boolean) => void): void {
  const latest = useRef({ plaque, onAnswer });
  latest.current = { plaque, onAnswer };
  const id = plaque?.id ?? null;
  useEffect(() => {
    const posted = latest.current.plaque;
    if (posted !== null) postPlaque(posted, (accepted) => latest.current.onAnswer(accepted));
  }, [key]);
  useEffect(() => (id === null ? undefined : () => dismissPlaque(id)), [id]);
}

/** L'avis est gardé tant que sa plaque est dans la file : partie (4 s, ✕, ou file vidée en fin d'appel), il s'oublie. */
function useNoticePlaque(plaque: CallPlaque | null, notice: CallRecordingState['notice'], onDismiss: () => void): void {
  const latest = useRef({ plaque, onDismiss });
  latest.current = { plaque, onDismiss };
  useEffect(() => {
    const posted = latest.current.plaque;
    if (posted === null) return undefined;
    postPlaque(posted);
    const unfollow = callPlaqueStore.subscribe(({ queue }) => {
      if (!queue.some((item) => item.id === posted.id)) latest.current.onDismiss();
    });
    return () => {
      unfollow();
      dismissPlaque(posted.id);
    };
  }, [notice]);
}

function useRecordingPlaques(plaques: Plaques, state: CallRecordingState, { onAnswer, onStop, onDismiss }: Gestures): void {
  const { view, notice } = state;
  const recordingId = view.kind === 'pending' ? view.recordingId : '';
  usePostedPlaque(plaques.consent, `${recordingId}:${plaques.consent?.text ?? ''}`, (accepted) => {
    impact('medium');
    onAnswer(accepted);
  });
  usePostedPlaque(plaques.waiting, plaques.waiting?.text ?? '', () => {
    impact('medium');
    onStop();
  });
  useNoticePlaque(plaques.notice, notice, onDismiss);
}

/**
 * LA PLAQUE HORS DE LA PILULE — la première plaque d'enregistrement de la file quand aucune barre du bas ne la
 * montre : la question toujours (G1.6 : elle ne se cache jamais) ; l'attente et les avis seulement quand l'appel
 * n'est pas en plein écran, où ils se rangent avec le reste.
 */
function PlaqueDock({ language, reserveEnd }: { readonly language: InterfaceLanguage; readonly reserveEnd: number }) {
  const state = useStore(callPlaqueStore);
  const chromeStowed = useStore(callChromeStore, (chrome) => chrome.stowed);
  const inFull = useStore(callStore, ({ call }) => call !== null && call.display === 'full' && call.phase.kind !== 'ended');
  const seated = state.seats > 0 && !chromeStowed;
  const plaque = seated ? null : (state.queue.find((item) => RECORDING_IDS.has(item.id) && (item.what.kind === 'request' || !inFull)) ?? null);
  return (
    <HeldSwap value={plaque} shape="bottom" className="fixed inset-x-3 z-[215] mx-auto max-w-md" style={{ bottom: 'calc(env(safe-area-inset-bottom) + 1rem)', ...(reserveEnd === 0 ? {} : { insetInlineEnd: `calc(0.75rem + ${reserveEnd}px)` }) }} data-call-recording-layer="dock">
      {(held) => {
        const row = (
          <Suspense fallback={null}>
            <CallPlaqueRow plaque={held} autoDismissMs={plaqueAutoDismissMs(held)} posted={state.posted[held.id] ?? 0} language={language} onAnswer={(accepted) => answerPlaque(held.id, accepted)} onDismiss={() => dismissPlaque(held.id)} />
          </Suspense>
        );
        return held.what.kind === 'request' ? (
          <MeeshyGlass role="alertdialog" aria-label={held.text} density="dense" className="rounded-card text-on-media">
            {row}
          </MeeshyGlass>
        ) : (
          <MeeshyGlass role="status" aria-label={held.text} density="dense" className="rounded-card text-on-media">
            {held.what.kind === 'announcement' ? <span className="sr-only">{held.text}</span> : null}
            {row}
          </MeeshyGlass>
        );
      }}
    </HeldSwap>
  );
}

export function CallRecordingPanel({
  state,
  requesterName,
  language,
  onAnswer,
  onStop,
  onDismiss,
  stowed = false,
  offset = 0,
  reserveEnd = 0,
}: {
  readonly state: CallRecordingState;
  readonly requesterName: string;
  readonly language: InterfaceLanguage;
  readonly onAnswer: (accepted: boolean) => void;
  readonly onStop: () => void;
  readonly onDismiss: () => void;
  /** Un toucher (ou un mode) a rangé les commandes : la capsule part avec elles (G1.1, R3.6). */
  readonly stowed?: boolean;
  /** Ce que les bandeaux posés avant lui prennent sous l'en-tête (px). */
  readonly offset?: number;
  /** La place que la colonne du journal prend au bord de fin (px) : la capsule et la feuille se centrent sur la scène qu'elle laisse (W1.4). */
  readonly reserveEnd?: number;
}) {
  const { view, notice } = state;
  useRecordingPlaques(
    {
      consent: recordingConsentPlaque({ view, language, requesterName }),
      waiting: recordingWaitingPlaque({ view, language }),
      notice: recordingNoticePlaque({ notice, language }),
    },
    state,
    { onAnswer, onStop, onDismiss },
  );
  return (
    <>
      <HeldSwap value={view.kind === 'recording' ? true : null} shape="top" className="fixed inset-x-0 z-[215] mx-auto w-fit" style={{ top: topOf(offset), ...(reserveEnd === 0 ? {} : { insetInlineEnd: reserveEnd }) }} data-call-recording-layer="status">
        {() => <StatusCapsule language={language} stowed={stowed} offset={offset} reserveEnd={reserveEnd} onStop={onStop} />}
      </HeldSwap>
      <PlaqueDock language={language} reserveEnd={reserveEnd} />
    </>
  );
}

export default function CallRecordingLayer() {
  const state = useStore(callRecordingStore);
  const requesterId = state.view.kind === 'pending' ? state.view.requesterId : null;
  const requesterName = useStore(callStore, (calls) => (requesterId === null ? null : (calls.call?.members[requesterId]?.name ?? null)));
  const language = currentInterfaceLanguage();
  const stowed = useStore(callChromeStore, (chrome) => chrome.stowed);
  const reserveEnd = useStore(callChromeStore, (chrome) => chrome.journalReserve);
  const offset = useStore(callStore, (calls) => topBannersAbove('recording', { 'screen-share': calls.call?.display === 'full' && calls.call.screenSharing }));
  useEffect(() => bindCallRecordingAwayInBrowser(), []);
  return (
    <CallRecordingPanel
      state={state}
      requesterName={requesterName ?? translate(language, 'callRecording.someone')}
      language={language}
      onAnswer={(accepted) => void callRecording.answer(accepted)}
      onStop={() => void callRecording.stop()}
      onDismiss={callRecording.dismiss}
      stowed={stowed}
      offset={offset}
      reserveEnd={reserveEnd}
    />
  );
}
