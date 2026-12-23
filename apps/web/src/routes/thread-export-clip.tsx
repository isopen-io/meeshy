import '@/styles/export-clip.css';
import { useEffect, useRef, useState, type RefObject } from 'react';

import { GlyphSvg } from '@/components/glyph';
import { LINKS_GLYPHS } from '@/components/glyphs-links';
import { clipLengths, clipWindow, defaultClipLength, trimClip, type CardClipLength, type CardClipOutput, type CardClipWindow } from '@/lib/export/imager-clip';
import type { MessageCardInput } from '@/lib/export/message-card-layout';
import type { CardSource } from '@/lib/export/message-card-paint';
import type { MessageCardMediaItem } from '@/lib/export/message-card-subject';
import { translate } from '@/lib/i18n-catalog';
import { translateExportCard } from '@/lib/i18n-export-card-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { formatMediaTime } from '@/lib/view/seek-track';

import { trackOf } from './thread-export-output';
import { chipsItem, OptionStrip, type OptionGroup } from './thread-export-strip';

/**
 * **L'EXTRAIT D'UN SON OU D'UNE VIDÉO** (#26086, `imager-vue-finale.md` § 9) —
 * tout le média par défaut, ou une durée, ou ce que deux poignées gardent. Le
 * fichier se lit UNE fois, quand une sortie animée est choisie : il donne sa
 * durée, sert l'écoute dans l'aperçu, puis l'export.
 */
export type ClipMedia = { readonly url: string; readonly durationS: number | null; readonly dispose: () => void };
export type ClipLoader = (item: MessageCardMediaItem) => Promise<ClipMedia | null>;
export type ClipPlayer = (params: {
  readonly canvas: HTMLCanvasElement;
  readonly input: MessageCardInput;
  readonly sources: readonly (CardSource | null)[];
  readonly item: MessageCardMediaItem;
  readonly index: number;
  readonly url: string;
  readonly window: CardClipWindow;
  readonly signal: AbortSignal;
  readonly onShown: () => void;
}) => Promise<boolean>;

const METADATA_TIMEOUT_MS = 8000;

/** La durée que le fichier dit de lui-même — `null` : illisible, ou un flux sans fin. */
const durationOf = (url: string, kind: 'audio' | 'video'): Promise<number | null> =>
  new Promise((resolve) => {
    const probe = document.createElement(kind);
    const settle = (seconds: number | null) => {
      clearTimeout(timer);
      probe.removeAttribute('src');
      resolve(seconds !== null && Number.isFinite(seconds) && seconds > 0 ? seconds : null);
    };
    const timer = setTimeout(() => settle(null), METADATA_TIMEOUT_MS);
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => settle(probe.duration);
    probe.onerror = () => settle(null);
    probe.src = url;
  });

export const defaultClipLoader: ClipLoader = async (item) => {
  const { fetchCardMediaBlob } = await import('@/lib/export/message-card-fetch');
  const blob = await fetchCardMediaBlob(item.url, item.id);
  if (blob === null) return null;
  const url = URL.createObjectURL(blob);
  return { url, durationS: await durationOf(url, item.card.kind === 'audio' ? 'audio' : 'video'), dispose: () => URL.revokeObjectURL(url) };
};

const PLAYER_MAX_WIDTH = 1080;

export const defaultClipPlayer: ClipPlayer = async ({ item, index, url, window: clip, canvas, ...rest }) => {
  const { playCardClip } = await import('@/lib/export/message-card-motion');
  const width = Math.min(PLAYER_MAX_WIDTH, Math.max(1, Math.round(canvas.clientWidth * (window.devicePixelRatio || 1))));
  return playCardClip({ ...rest, canvas, width, track: trackOf(item, index, url), window: { startMs: clip.start * 1000, durationMs: clip.duration * 1000 } });
};

export type ClipTarget = { readonly item: MessageCardMediaItem; readonly index: number };

type Choice = { readonly key: string; readonly length: CardClipLength | null; readonly window: CardClipWindow | null; readonly start: number };

export type ClipDesk = {
  readonly output: CardClipOutput;
  /** La durée du média, en secondes — `null` tant qu'elle n'est pas connue. */
  readonly total: number | null;
  readonly window: CardClipWindow;
  /** La durée choisie — `null` : les poignées ont décidé. */
  readonly length: CardClipLength | null;
  readonly playing: boolean;
  /** Le fichier se lit encore : sa durée n'est pas sûre. */
  readonly loading: boolean;
  readonly onLength: (length: CardClipLength) => void;
  readonly onTrim: (handle: 'start' | 'end', to: number) => void;
  readonly onListen: () => void;
};

export type ClipHandle = {
  readonly desk: ClipDesk;
  /** Le fichier et le passage, une fois la durée connue : ce que l'export attend. */
  readonly settled: () => Promise<{ readonly url: string | null; readonly window: CardClipWindow }>;
  readonly key: string;
  readonly stop: () => void;
};

const declaredTotal = (item: MessageCardMediaItem | null): number | null => (item?.card.kind === 'audio' && item.card.durationMs > 0 ? item.card.durationMs / 1000 : null);

export function useClip(params: {
  /** Ce qui joue dans la sortie choisie — `null` : une image, ou rien à jouer. */
  readonly target: ClipTarget | null;
  readonly output: CardClipOutput;
  readonly load: ClipLoader;
  readonly play: ClipPlayer;
  readonly canvas: RefObject<HTMLCanvasElement | null>;
  readonly job: { readonly key: string; readonly input: MessageCardInput; readonly sources: readonly (CardSource | null)[] };
}): ClipHandle {
  const { target, output } = params;
  const id = target?.item.id ?? null;
  const [media, setMedia] = useState<{ readonly id: string; readonly media: ClipMedia | null } | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [playing, setPlaying] = useState(false);
  const loading = useRef<{ readonly id: string; readonly media: Promise<ClipMedia | null> } | null>(null);
  const player = useRef<AbortController | null>(null);

  useEffect(() => {
    if (target === null || id === null) return undefined;
    let live = true;
    const pending = params.load(target.item).catch(() => null);
    loading.current = { id, media: pending };
    void pending.then((found) => {
      if (live) setMedia({ id, media: found });
    });
    return () => {
      live = false;
      loading.current = null;
      void pending.then((found) => found?.dispose());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const stop = () => {
    player.current?.abort();
    player.current = null;
    setPlaying(false);
  };
  const choiceKey = `${output}|${id ?? ''}`;
  /* Changer la carte, la sortie ou le média tait l'écoute : elle montrerait une carte qui n'est plus celle-là. */
  useEffect(() => stop, [params.job.key, choiceKey]);

  const windowIn = (total: number | null): { readonly length: CardClipLength | null; readonly window: CardClipWindow } => {
    const current = choice?.key === choiceKey ? choice : null;
    if (current !== null && current.window !== null && total !== null) return { length: null, window: current.window };
    const length = current?.length ?? defaultClipLength(output, total);
    return { length, window: clipWindow({ output, total, length, start: current?.start ?? 0 }) };
  };
  const known = media !== null && media.id === id ? media.media : null;
  const total = known?.durationS ?? declaredTotal(target?.item ?? null);
  const shown = windowIn(total);

  const listen = () => {
    if (playing) {
      stop();
      return;
    }
    const canvas = params.canvas.current;
    const media = loading.current?.media;
    if (canvas === null || target === null || media === undefined) return;
    player.current?.abort();
    const controller = new AbortController();
    player.current = controller;
    const { signal } = controller;
    const { input, sources } = params.job;
    void media
      .then((found) => (found === null || signal.aborted ? false : params.play({ canvas, input, sources, item: target.item, index: target.index, url: found.url, window: shown.window, signal, onShown: () => setPlaying(true) })))
      .catch(() => false)
      .then(() => {
        if (player.current === controller) stop();
      });
  };

  return {
    key: `${shown.window.start}+${shown.window.duration}`,
    settled: async () => {
      const found = (await loading.current?.media) ?? null;
      return { url: found?.url ?? null, window: windowIn(found?.durationS ?? declaredTotal(target?.item ?? null)).window };
    },
    stop,
    desk: {
      output,
      total,
      ...shown,
      playing,
      loading: media?.id !== id,
      onLength: (length) => setChoice({ key: choiceKey, length, window: null, start: shown.window.start }),
      onTrim: (handle, to) => {
        if (total === null) return;
        const window = trimClip(shown.window, handle, to, { output, total });
        setChoice({ key: choiceKey, length: null, window, start: window.start });
      },
      onListen: listen,
    },
  };
}

const SECONDS: Readonly<Partial<Record<CardClipLength, number>>> = { s3: 3, s5: 5, s6: 6, s15: 15, s30: 30, s60: 60 };
const SHARES: Readonly<Partial<Record<CardClipLength, string>>> = { q1: '1/4', q2: '2/4', q3: '3/4' };

const lengthLabel = (language: InterfaceLanguage, length: CardClipLength): string => {
  const seconds = SECONDS[length];
  if (seconds === undefined) return SHARES[length] ?? translateExportCard(language, 'export.card.clip.all');
  return seconds === 60
    ? new Intl.NumberFormat(language, { style: 'unit', unit: 'minute', unitDisplay: 'short' }).format(1)
    : new Intl.NumberFormat(language, { style: 'unit', unit: 'second', unitDisplay: 'narrow' }).format(seconds);
};

const TRIM_STEP = 0.1;

/** La bande : ce qu'on garde entre deux curseurs natifs — le clavier et le lecteur d'écran les lisent d'eux-mêmes. */
function ClipBand({ language, desk, total, peaks }: { readonly language: InterfaceLanguage; readonly desk: ClipDesk; readonly total: number; readonly peaks: readonly number[] }) {
  const end = desk.window.start + desk.window.duration;
  const share = (seconds: number) => `${(seconds / total) * 100}%`;
  const handle = (which: 'start' | 'end', value: number) => (
    <input
      type="range"
      className="export-clip__handle"
      data-export-clip-handle={which}
      aria-label={translateExportCard(language, which === 'start' ? 'export.card.clip.start' : 'export.card.clip.end')}
      aria-valuetext={formatMediaTime(value)}
      min={0}
      max={total}
      step={TRIM_STEP}
      value={value}
      /* Au bout de la bande les deux poignées se touchent : celle qui peut encore bouger passe devant. */
      style={{ zIndex: which === 'start' && desk.window.start > total / 2 ? 2 : 1 }}
      onInput={(event) => desk.onTrim(which, Number(event.currentTarget.value))}
    />
  );
  return (
    <div dir="ltr" data-export-clip-band="" className="export-clip">
      <div aria-hidden="true" className="export-clip__band">
        {peaks.map((peak, index) => (
          <span key={index} style={{ height: `${Math.max(8, peak * 100)}%` }} />
        ))}
        <span className="export-clip__kept" style={{ left: share(desk.window.start), width: share(desk.window.duration) }} />
      </div>
      {handle('start', desk.window.start)}
      {handle('end', end)}
      <p aria-hidden="true" className="export-clip__times tabular-nums">
        <span>{formatMediaTime(desk.window.start)}</span>
        <span>{formatMediaTime(end)}</span>
      </p>
    </div>
  );
}

export function ClipOptions({ language, desk, peaks }: { readonly language: InterfaceLanguage; readonly desk: ClipDesk; readonly peaks: readonly number[] }) {
  if (desk.total === null && desk.loading) {
    return (
      <p role="status" data-export-options="clip" className="w-full px-3 text-center text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
        {translate(language, 'media_hub.loading')}
      </p>
    );
  }
  const { total } = desk;
  /* « Tout » d'abord : le choix par défaut se voit à côté de la bande, sans défiler. */
  const lengths = [...clipLengths(desk.output, total)].sort((a, b) => Number(b === 'all') - Number(a === 'all'));
  const listen: OptionGroup = {
    id: 'clip-listen',
    label: translateExportCard(language, 'export.card.clip.listen'),
    mode: 'actions',
    chips: [
      {
        id: 'listen',
        title: '',
        accessibilityLabel: translateExportCard(language, desk.playing ? 'export.card.clip.pause' : 'export.card.clip.listen'),
        kind: 'action',
        icon: <GlyphSvg glyph={desk.playing ? LINKS_GLYPHS.pauseCircle : LINKS_GLYPHS.playCircle} size={22} />,
        probe: { 'data-export-clip-listen': desk.playing ? 'playing' : '' },
      },
    ],
    selection: [],
    onTap: desk.onListen,
  };
  const pick: OptionGroup = {
    id: 'clip',
    label: translateExportCard(language, 'export.card.facet.clip'),
    mode: 'single',
    chips: lengths.map((length) => ({ id: length, title: lengthLabel(language, length), probe: { 'data-export-clip-length': length } })),
    selection: desk.length === null ? [] : [desk.length],
    onTap: (tapped) => {
      const length = lengths.find((candidate) => candidate === tapped);
      if (length !== undefined) desk.onLength(length);
    },
  };
  return (
    <OptionStrip
      name="clip"
      fromStart
      items={[chipsItem(listen), ...(total === null ? [] : [{ id: 'band', node: <ClipBand language={language} desk={desk} total={total} peaks={peaks} /> }, chipsItem(pick)])]}
    />
  );
}
