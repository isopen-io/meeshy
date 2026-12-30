import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useStore } from 'zustand/react';

import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { relationLinksQueryOptions, type RelationDeps } from '@/lib/api/relations';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import { watchRealtime, type WatchRealtime } from '@/lib/api/watch-realtime';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { knownPersonByIdInConversations } from '@/lib/profile/known-people-cache';
import { bindTalkieLive, talkieStore, type LiveTalkie, type TalkieStoreApi } from '@/lib/talkie/talkie-live';
import { createTalkieCapture, talkieEncodingSupportedOnce } from '@/lib/talkie/talkie-encoder';
import { talkiePlayer, type TalkieSink } from '@/lib/talkie/talkie-player';
import type { TalkieCaptureFactory, TalkiePressMode, TalkieSendOutcome, TalkieVoiceCopier } from '@/lib/talkie/talkie-sender';
import { bindTalkieWake } from '@/lib/talkie/talkie-wake-intent';
import { useCirclesCatalog } from '@/lib/use-circles-catalog';
import { layerMotion, useLayerPresence } from '@/lib/view/dialog-exit';
import { mediaCoordinator, type MediaCoordinator } from '@/lib/view/media-coordinator';
import { talkieHoldHandlers, talkieOfferedAt, talkieOutcomeNotice, useTalkiePressMode, useTalkieSender } from '@/routes/user-profile-talkie';

import { GlyphSvg } from './glyph';
import { GLYPHS } from './glyphs';
import { ThreadHeaderNotice, useTransientNotice } from './thread-header-notice';

/**
 * **LE TALKIE REÇU, ONGLET OUVERT** (#16638, sous-lot `proche-talkie@web`) — un
 * Proche appuie et parle : sa voix sort ici SANS décrocher, fragment par
 * fragment, dès qu'elle arrive (D-4).
 *
 * - L'indicateur est DISCRET et NON MODAL (`role="status"`) : on continue ce
 *   qu'on faisait pendant qu'on écoute. Le Bring, lui, prend l'écran ; le
 *   talkie ne le prend jamais.
 * - « Couper » fait taire CETTE prise de parole sur cet onglet, au geste. Pour ne
 *   plus l'entendre du tout, c'est « Couper son talkie » sur la fiche du lien.
 * - L'émetteur est nommé par les caches de l'onglet ; inconnu, il est
 *   « Quelqu'un », jamais inventé.
 * - Onglet fermé : la notification du worker (« X vous parle ») rouvre l'app,
 *   qui rattrape la voix (`talkie-wake-intent.ts`, #17144).
 * - **Répondre depuis le bandeau, où qu'on soit** (#18822, jumelle de #18820) :
 *   un micro « Parler » à MAINTENIR, seulement si l'émission vers ce
 *   correspondant est ouverte (même loi que la fiche et l'en-tête : dès Proche,
 *   AAC encodable, pas de `TALKIE_NOT_ALLOWED`) — rien de grisé. Répondre ne
 *   coupe PAS la voix reçue (#26825, #20579) : on reçoit pendant qu'on parle, et
 *   l'écho est l'affaire du micro, ouvert avec `echoCancellation`
 *   (`talkie-encoder.ts`). Le bandeau reste jusqu'à ce que la réponse soit
 *   partie ; « Couper » le quitte dès que la voix a fini.
 * - **Ce qu'on écoutait se tait pendant la voix, puis reprend** : tant que le
 *   bandeau a quelqu'un à montrer, le coordinateur de média est interrompu
 *   (vocal, vidéo, réel, lecteur natif en pause ; séance « Ensemble » muette).
 */

const viewerIdOf = (): string | null => resolveViewer({ source: apiDeps.source, session: sessionStore.getState().session }).id ?? null;

export function TalkieIncomingView({
  language,
  talkie,
  name,
  onMute,
  leaving = false,
  live = true,
  talk = null,
}: {
  readonly language: InterfaceLanguage;
  readonly talkie: LiveTalkie;
  readonly name: string;
  readonly onMute: () => void;
  readonly leaving?: boolean;
  /** La voix sonne encore : « Couper » a de quoi faire taire. Faux quand elle a fini avant la réponse. */
  readonly live?: boolean;
  /** Le micro « Parler », quand l'émission vers ce correspondant est ouverte. */
  readonly talk?: ReactNode;
}) {
  const title = translateCircles(language, 'talkie.incoming.title', { name });
  const mute = translateCircles(language, 'talkie.incoming.mute');
  return (
    <div
      role="status"
      aria-live="polite"
      data-talkie-incoming={talkie.talkieId}
      className="fixed inset-x-0 top-0 z-[80] flex justify-center px-4"
      {...layerMotion(leaving, { paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)', pointerEvents: 'none', '--layer-shift': '0 -8px' } as CSSProperties)}
    >
      <div
        className="flex items-center gap-3 rounded-full py-1 pl-4 pr-1 shadow-lg"
        style={{ backgroundColor: 'var(--color-brand)', color: 'var(--color-on-state)', pointerEvents: 'auto' }}
      >
        <span aria-hidden="true" className="motion-safe:animate-pulse">
          🎙️
        </span>
        <span className="text-body font-semibold">{title}</span>
        {live ? (
          <button
            type="button"
            data-talkie-mute={talkie.talkieId}
            aria-label={`${mute} — ${title}`}
            onClick={onMute}
            className="btn-press grid place-items-center rounded-full px-4 text-body font-bold focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ minHeight: 44, backgroundColor: 'var(--color-on-state)', color: 'var(--color-brand)', outlineColor: 'var(--color-on-state)' }}
          >
            {mute}
          </button>
        ) : null}
        {talk}
      </div>
    </div>
  );
}

/** Le micro « Parler » du bandeau : maintenir, parler, relâcher — le geste de la fiche et de l'en-tête. */
function TalkieBannerTalk({
  language,
  name,
  pressed,
  mode,
  onPress,
  onRelease,
}: {
  readonly language: InterfaceLanguage;
  readonly name: string;
  readonly pressed: boolean;
  readonly mode: TalkiePressMode;
  readonly onPress: () => void;
  readonly onRelease: () => void;
}) {
  return (
    <button
      type="button"
      data-talkie-talk=""
      aria-pressed={pressed}
      aria-label={translateCircles(language, mode === 'voice-message' ? 'talkie.send.leaveVoice.a11y' : 'talkie.send.hold.a11y', { name })}
      {...talkieHoldHandlers({ onPress, onRelease })}
      className="btn-press grid select-none place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{
        width: 44,
        height: 44,
        touchAction: 'none',
        WebkitTouchCallout: 'none',
        outlineColor: 'var(--color-on-state)',
        backgroundColor: pressed ? 'var(--color-on-state)' : 'color-mix(in srgb, var(--color-on-state) 22%, transparent)',
        color: pressed ? 'var(--color-brand)' : 'var(--color-on-state)',
        transform: pressed ? 'scale(0.92)' : undefined,
      }}
    >
      <GlyphSvg glyph={GLYPHS.microphone} size={18} />
    </button>
  );
}

function useEncodes(supported: () => Promise<boolean>, wanted: boolean): boolean {
  const [encodes, setEncodes] = useState(false);
  useEffect(() => {
    if (!wanted) return undefined;
    let live = true;
    void supported().then((value) => {
      if (live) setEncodes(value);
    });
    return () => {
      live = false;
    };
  }, [supported, wanted]);
  return encodes;
}

export function TalkieHost({
  language,
  store = talkieStore,
  sink = talkiePlayer,
  watch = watchRealtime,
  deps = apiDeps,
  capture = createTalkieCapture(),
  supported = talkieEncodingSupportedOnce,
  copier,
  coordinator = mediaCoordinator,
}: {
  readonly language: InterfaceLanguage;
  readonly store?: TalkieStoreApi;
  readonly sink?: TalkieSink;
  readonly watch?: WatchRealtime;
  readonly deps?: RelationDeps;
  readonly capture?: TalkieCaptureFactory;
  readonly supported?: () => Promise<boolean>;
  readonly copier?: TalkieVoiceCopier;
  readonly coordinator?: MediaCoordinator;
}) {
  const ready = useCirclesCatalog(language);
  const talkie = useStore(store, (state) => state.active[0] ?? null);
  const count = useStore(store, (state) => state.active.length);
  const [replyingTo, setReplyingTo] = useState<LiveTalkie | null>(null);
  const [withdrawn, setWithdrawn] = useState<ReadonlySet<string>>(() => new Set());
  const [notice, announceNotice] = useTransientNotice();
  const captureRef = useRef(capture);
  const pressedMode = useRef<TalkiePressMode>('talkie');
  const onOutcome = (outcome: TalkieSendOutcome): void => {
    const peerId = replyingRef.current?.fromUserId;
    if (outcome === 'not-allowed') {
      if (peerId !== undefined) setWithdrawn((current) => new Set([...current, peerId]));
      return;
    }
    announceNotice(translateCircles(language, talkieOutcomeNotice(outcome, pressedMode.current)));
  };
  const sender = useTalkieSender({ watch, capture: captureRef.current, onOutcome, language, ...(copier === undefined ? {} : { copier }) });
  const phase = useStore(sender.store, (state) => state.phase.kind);
  const replying = phase === 'idle' ? null : replyingTo;
  const replyingRef = useRef(replying);
  replyingRef.current = replyingTo;
  const speaker = talkie ?? replying;
  const shown = useLayerPresence(ready ? speaker : null);
  const peerId = shown.value?.fromUserId ?? '';
  const links = useQuery({ ...relationLinksQueryOptions(deps), enabled: speaker !== null }, appQueryClient);
  const level = links.data?.find((candidate) => candidate.userId === peerId)?.effectiveLevel ?? null;
  const encodes = useEncodes(supported, speaker !== null);
  const mode = useTalkiePressMode(peerId);
  const holding = speaker !== null;

  useEffect(
    () =>
      watch((socket) => {
        const unbindLive = bindTalkieLive({ socket, store, sink, viewerId: viewerIdOf });
        const unbindWake = bindTalkieWake({ socket, sink });
        return () => {
          unbindWake();
          unbindLive();
        };
      }),
    [watch, store, sink],
  );

  useEffect(() => (holding ? coordinator.interrupt() : undefined), [holding, coordinator]);

  useEffect(() => {
    const wait = store.getState().msUntilExpiry();
    if (wait === null) return undefined;
    const timer = setTimeout(() => store.getState().expire().forEach((talkieId) => sink.silence(talkieId)), wait);
    return () => clearTimeout(timer);
  }, [store, sink, count, talkie?.talkieId]);

  const banner = notice === null ? null : <ThreadHeaderNotice text={notice} marker="talkie-banner" />;
  const shownTalkie = shown.value;
  if (shownTalkie === null) return banner;
  const known = knownPersonByIdInConversations(appQueryClient, shownTalkie.fromUserId);
  const name = known?.displayName ?? known?.username ?? translateCircles(language, 'talkie.incoming.someone');
  const silence = (talkieId: string): void => {
    store.getState().close(talkieId);
    sink.silence(talkieId);
  };
  const press = (): void => {
    setReplyingTo(shownTalkie);
    replyingRef.current = shownTalkie;
    pressedMode.current = mode;
    sender.press(shownTalkie.fromUserId, { mode });
  };
  const offered = encodes && !withdrawn.has(shownTalkie.fromUserId) && talkieOfferedAt(level);
  const live = talkie !== null && talkie.talkieId === shownTalkie.talkieId;
  const talk = offered ? (
    <TalkieBannerTalk language={language} name={name} pressed={replying !== null} mode={mode} onPress={press} onRelease={() => void sender.release()} />
  ) : null;
  return (
    <>
      <TalkieIncomingView language={language} talkie={shownTalkie} name={name} onMute={() => silence(shownTalkie.talkieId)} leaving={shown.leaving} live={live} talk={talk} />
      {banner}
    </>
  );
}
