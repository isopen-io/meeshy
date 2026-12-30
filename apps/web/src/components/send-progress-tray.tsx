import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useStore } from 'zustand/react';

import { sessionStore } from '@/lib/api/session';
import { loadSendSheetCatalog, translateSendSheet } from '@/lib/i18n-send-sheet-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { sendProgressStore } from '@/lib/send/send-progress';
import type { QueuedSend, SendQueue } from '@/lib/send/send-queue';
import { openSendSheet, type SendSheetRequest } from '@/lib/send/send-sheet-store';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';

import { MeeshyProgressRing } from './kit/meeshy-progress-ring';

/** Un envoi qui s'achève aussitôt la feuille fermée ne fait pas clignoter le bandeau. */
export const SEND_TRAY_DELAY_MS = 300;

const UNMEASURED = -1;

/** La place prise en bas : ce qui s'y pose aussi (`scene-export-tray.tsx`, `call-feedback-card.tsx`) monte d'autant. */
const SPACE = '--send-tray-space';
const GAP = 8;

function percentOf(send: QueuedSend): number {
  const fraction = send.run.sentPart(sendProgressStore.getState().pieces);
  return fraction === null ? UNMEASURED : Math.round(fraction * 100);
}

function lineOf(send: QueuedSend, language: InterfaceLanguage): string {
  const people = send.entries.filter((entry) => entry.target.kind !== 'publish');
  const [only] = people;
  if (only === undefined) return translateSendSheet(language, 'sendSheet.state.sending');
  if (people.length > 1) return translateSendSheet(language, 'sendSheet.tray.sendingMany', { count: String(people.length) });
  return translateSendSheet(language, 'sendSheet.tray.sending', { name: send.labels[only.key] ?? '' });
}

function SendRow({ send, language }: { readonly send: QueuedSend; readonly language: InterfaceLanguage }) {
  const read = (): number => percentOf(send);
  const percent = useSyncExternalStore(
    (notify) => {
      const stops = [sendProgressStore.subscribe(notify), send.run.subscribe(notify)];
      return () => stops.forEach((stop) => stop());
    },
    read,
    read,
  );
  const line = lineOf(send, language);
  return (
    <div
      data-send-tray-row={send.id}
      className="pointer-events-auto flex max-w-sm items-center gap-2.5 rounded-full py-1 ps-2 pe-1 shadow-cast"
      style={{ backgroundColor: 'var(--color-ios-card)', border: '1px solid var(--color-edge)' }}
    >
      <MeeshyProgressRing
        progress={percent === UNMEASURED ? null : percent / 100}
        label={line}
        busyText={translateSendSheet(language, 'sendSheet.state.sending')}
        diameter={32}
        showsPercent
        tone="theme"
        tint={{ solid: 'var(--color-ios-brand)' }}
      />
      <p className="min-w-0 flex-1 truncate text-caption" style={{ color: 'var(--color-ios-ink)' }}>
        {line}
      </p>
      <button
        type="button"
        aria-label={`${translateSendSheet(language, 'sendSheet.tray.open')} — ${line}`}
        onClick={() => openSendSheet(requestOf(send))}
        className={`min-h-11 shrink-0 rounded-full px-3 text-caption font-semibold focus-visible:outline-2 ${PRESS_FEEDBACK}`}
        style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
      >
        {translateSendSheet(language, 'sendSheet.tray.open')}
      </button>
    </div>
  );
}

/** La feuille rouverte ne montre que les fichiers qui font encore partie de l'envoi. */
function requestOf(send: QueuedSend): SendSheetRequest {
  const { withdrawn } = send.run.getState();
  const { payload } = send;
  return {
    payload: payload.kind === 'files' ? { kind: 'files', files: payload.files.filter((_, rank) => !withdrawn.includes(rank)) } : payload,
    intent: 'share',
    following: send,
  };
}

function useSettled(isWanted: boolean, language: InterfaceLanguage): boolean {
  const [isSettled, setSettled] = useState(false);
  useEffect(() => {
    if (!isWanted) return undefined;
    let isLive = true;
    const timer = setTimeout(() => {
      void loadSendSheetCatalog(language).then(
        () => (isLive ? setSettled(true) : undefined),
        () => undefined,
      );
    }, SEND_TRAY_DELAY_MS);
    return () => {
      isLive = false;
      clearTimeout(timer);
      setSettled(false);
    };
  }, [isWanted, language]);
  return isSettled;
}

function Rows({ sends, language }: { readonly sends: readonly QueuedSend[]; readonly language: InterfaceLanguage }) {
  const column = useRef<HTMLDivElement>(null);
  const count = sends.length;
  useLayoutEffect(() => {
    const node = column.current;
    if (node === null) return undefined;
    const { style } = document.documentElement;
    const measure = (): void => style.setProperty(SPACE, `${Math.ceil(node.getBoundingClientRect().height) + GAP}px`);
    measure();
    const resizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    resizes?.observe(node);
    return () => {
      resizes?.disconnect();
      style.removeProperty(SPACE);
    };
  }, [count]);
  return (
    <div
      ref={column}
      data-send-tray=""
      className="pointer-events-none fixed inset-x-0 z-[140] flex flex-col items-center gap-2 px-4"
      style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 88px)' }}
    >
      {sends.map((send) => (
        <SendRow key={send.id} send={send} language={language} />
      ))}
    </div>
  );
}

/**
 * L'AVANCEMENT D'UN ENVOI, FEUILLE FERMÉE (#26814) — là où se posent déjà les
 * exports de publication en cours (`scene-export-tray.tsx`), sur tous les écrans :
 * l'anneau dit la part envoyée, « Voir » rouvre la feuille sur ses fichiers, où
 * chacun s'annule. La fin, elle, se dit par la pilule des retours.
 *
 * Un envoi qui attend le réseau n'avance pas : il ne garde pas de bandeau.
 */
export function SendProgressTray({ queue }: { readonly queue: SendQueue }) {
  const readIds = (): string => queue.unattended().map((send) => send.id).join(' ');
  useSyncExternalStore(queue.subscribe, readIds, readIds);
  /* La file ne rend que les envois du compte ACTIF : en changer se redessine, sans attendre qu'un envoi progresse. */
  useStore(sessionStore, (state) => (state.session.status === 'authenticated' ? state.session.user.id : null));
  const language = currentInterfaceLanguage();
  const underway = queue.unattended();
  const isSettled = useSettled(underway.length > 0, language);
  if (underway.length === 0 || !isSettled) return null;
  return <Rows sends={underway} language={language} />;
}
