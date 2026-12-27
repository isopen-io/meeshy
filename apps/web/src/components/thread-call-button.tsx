import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useStore } from 'zustand/react';

import { ChromeActionDisc, CHROME_ACTION_HIT_CLASS } from './chrome-action';
import { Glyph, GlyphSvg } from './glyph';
import { CALLS_GLYPHS } from './glyphs-calls';
import { conversationActiveCallQueryKey, joinableCall } from '@/lib/api/call-sessions';
import { apiConfig } from '@/lib/api/config';
import { appQueryClient } from '@/lib/api/query-client';
import { realtimeHolds } from '@/lib/api/return-rereads';
import { sessionStore } from '@/lib/api/session';
import { callActions } from '@/lib/calls/call-actions';
import { rememberCallIdentity } from '@/lib/calls/call-notice';
import { callStore, elapsedSeconds, formatCallClock, liveCallIn, type CallMedia } from '@/lib/calls/call-store';
import { conversationActiveCallQuery, knownActiveCall } from '@/lib/calls/conversation-active-call-query';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { layerMotion, useLayerPresence } from '@/lib/view/dialog-exit';
import { useCoveredPoll } from '@/lib/view/use-covered-poll';

/** Le compteur « appel en cours » (`returnToCallIndicator` d'iOS) : point vert, combiné, durée quand l'appel est établi. */
function ReturnCounter({ conversationId }: { readonly conversationId: string }) {
  const call = useStore(callStore, (state) => liveCallIn(state, conversationId));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const handle = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(handle);
  }, []);
  return (
    <span
      aria-hidden="true"
      className="flex items-center gap-1 whitespace-nowrap rounded-chip px-2.5 text-check font-semibold tabular-nums"
      style={{ height: 30, color: 'var(--color-success)', backgroundColor: 'color-mix(in srgb, var(--color-success) 8%, transparent)' }}
    >
      <span className="size-[7px] rounded-full" style={{ background: 'var(--color-success)' }} />
      <Glyph name="phone" size={12} />
      {call === null || call.connectedAt === null ? null : <span data-thread-call-clock="">{formatCallClock(elapsedSeconds(call, now))}</span>}
    </span>
  );
}

/**
 * **LE BOUTON D'APPEL DU FIL** (#6382, #8045) — iOS pose deux boutons,
 * vocal et vidéo (`ConversationView+Header.swift`, `HeaderCallButtonsView`) ;
 * l'en-tête web tient déjà 208 px à 320 de large (retour + chip + appel +
 * recherche + avatar), donc le même choix passe par UN bouton et un menu de
 * deux lignes — deux gestes, le plafond de la dimension 7.
 *
 * Pendant un appel dans CETTE conversation, le bouton devient « Revenir à
 * l'appel », vert (iOS : l'indicateur vert « tap to return »).
 *
 * **Un appel en cours SANS le lecteur devient « Rejoindre »** (H3, lot 3) —
 * la pastille verte du legacy (`OngoingCallBanner`) et d'iOS. L'appel vient
 * de la fiche ou de la ligne, puis de `conversation:updated`, qui l'écrit à
 * chaque début et à chaque fin (`realtime-active-call.ts`, #26649).
 * `GET /conversations/:id/active-call` n'est plus que le filet : à l'ouverture
 * quand ni l'une ni l'autre n'en parle, et toutes les 15 s tant qu'un appel est
 * offert ou que le temps réel est coupé. La réponse de la passerelle, quand elle
 * est là, l'emporte sur la ligne.
 */
export const THREAD_ACTIVE_CALL_POLL_MS = 15_000;

export function ThreadCallButton({
  conversationId,
  title,
  avatar,
  group,
  liveCallHint = null,
  mayStart = true,
  peerKey = null,
}: {
  readonly conversationId: string;
  readonly title: string;
  readonly avatar: string | null;
  readonly group: boolean;
  /** L'appel en cours que la ligne de liste connaît déjà (`activeCall`), `null` sinon. */
  readonly liveCallHint?: { readonly id: string; readonly kind: string } | null;
  /** Le lecteur peut-il LANCER un appel ici (`threadCallOffer`, #10207) ? Sans
      ce droit, seules les portes d'un appel déjà en cours restent :
      « Rejoindre » et « Revenir à l'appel ». */
  readonly mayStart?: boolean;
  /** Le compte du pair d'un direct (#10956) : l'appel peint sa présence servie. */
  readonly peerKey?: string | null;
}) {
  const language = currentInterfaceLanguage();
  const [open, setOpen] = useState(false);
  const presence = useLayerPresence(open ? true : null);
  const root = useRef<HTMLDivElement | null>(null);
  const live = useStore(callStore, (state) => liveCallIn(state, conversationId) !== null);
  /* La passerelle refuse l'appel à un invité anonyme (`CallEventsHandler.ts`,
     `allowAnonymous: false`) : un bouton qui échouerait à coup sûr ne s'affiche pas. */
  const signedIn = useStore(sessionStore, (state) => state.session.status === 'authenticated') || apiConfig.source === 'fixtures';

  const served = useQuery(
    {
      ...conversationActiveCallQuery(conversationId),
      enabled: signedIn && !live,
      staleTime: THREAD_ACTIVE_CALL_POLL_MS,
      initialData: () => knownActiveCall(appQueryClient, conversationId)?.call,
      refetchOnMount: (query) => query.state.isInvalidated || !realtimeHolds(appQueryClient),
    },
    appQueryClient,
  );
  useCoveredPoll({
    queryClient: appQueryClient,
    queryKey: conversationActiveCallQueryKey(conversationId),
    periodMs: THREAD_ACTIVE_CALL_POLL_MS,
    enabled: signedIn && !live,
    watched: served.data != null,
  });
  /* La fiche relue en dit plus long que la copie qui a ouvert le fil. */
  const hintedCallId = liveCallHint?.id ?? null;
  useEffect(() => {
    const queryKey = conversationActiveCallQueryKey(conversationId);
    const known = knownActiveCall(appQueryClient, conversationId);
    if (known !== undefined && known.at > (appQueryClient.getQueryState(queryKey)?.dataUpdatedAt ?? 0)) appQueryClient.setQueryData(queryKey, known.call);
  }, [conversationId, hintedCallId]);
  const joinable = joinableCall(served.data, liveCallHint, { failed: served.isError });

  useEffect(() => {
    rememberCallIdentity(conversationId, { title, avatar, isGroup: group });
  }, [conversationId, title, avatar, group]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: PointerEvent) => {
      if (root.current !== null && event.target instanceof Node && !root.current.contains(event.target)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const call = (media: CallMedia) => {
    setOpen(false);
    callActions.start({ conversationId, media, title, avatar, isGroup: group, peerKey });
  };

  if (!signedIn) return null;
  if (!live && joinable !== null) {
    return (
      <button
        type="button"
        className="grid min-h-11 shrink-0 place-items-center focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ outlineColor: 'var(--color-success)' }}
        aria-label={translate(language, 'callJoin.header')}
        onClick={() => callActions.join({ conversationId, callId: joinable.callId, media: joinable.media, title, avatar, isGroup: group, peerKey })}
        data-thread-call="join"
      >
        <span
          aria-hidden="true"
          className="flex items-center gap-1 whitespace-nowrap rounded-chip px-2.5 text-check font-semibold"
          style={{ height: 30, color: 'var(--color-success)', backgroundColor: 'color-mix(in srgb, var(--color-success) 8%, transparent)' }}
        >
          <Glyph name="phone" size={12} />
          {translate(language, 'callJoin.action')}
        </span>
      </button>
    );
  }
  if (live) {
    return (
      <button type="button" className="chrome-action grid min-h-11 min-w-11 shrink-0 place-items-center focus-visible:outline-2 focus-visible:outline-offset-2" style={{ outlineColor: 'var(--color-success)' }} aria-label={translate(language, 'call.action.return')} onClick={callActions.expand} data-thread-call="return">
        <ReturnCounter conversationId={conversationId} />
      </button>
    );
  }
  if (!mayStart) return null;

  return (
    <div ref={root} className="relative shrink-0">
      <button
        type="button"
        className={CHROME_ACTION_HIT_CLASS}
        style={{ color: 'var(--accent)' }}
        aria-label={translate(language, 'call.action.menu')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        data-thread-call="menu"
      >
        <ChromeActionDisc>
          <Glyph name="phone" size={13} />
        </ChromeActionDisc>
      </button>
      {presence.value === null ? null : (
        <div
          role="menu"
          className="absolute end-0 top-full z-50 mt-1 grid min-w-44 overflow-hidden rounded-card py-1 shadow-lg"
          {...layerMotion(presence.leaving, {
            '--layer-shift': '0 -4px',
            backgroundColor: 'var(--color-ios-card)',
            color: 'var(--color-ios-ink)',
          } as CSSProperties)}
        >
          <button type="button" role="menuitem" className="menu-row-press flex min-h-11 items-center gap-3 px-4 text-start text-body" onClick={() => call('audio')}>
            <Glyph name="phone" size={18} style={{ color: 'var(--accent)' }} />
            {translate(language, 'call.action.audio')}
          </button>
          <button type="button" role="menuitem" className="menu-row-press flex min-h-11 items-center gap-3 px-4 text-start text-body" onClick={() => call('video')}>
            <GlyphSvg glyph={CALLS_GLYPHS.videoCamera} size={18} style={{ color: 'var(--accent)' }} />
            {translate(language, 'call.action.video')}
          </button>
        </div>
      )}
    </div>
  );
}
