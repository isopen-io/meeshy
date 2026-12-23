import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';

import type { ImagerLinkPreview } from '@/lib/export/imager-link-preview';
import type { MessageCardDelivery, MessageCardIntent } from '@/lib/export/deliver-message-card';
import type { CardFraming } from '@/lib/export/message-card-framing';
import type { CardRegion, MessageCardInput } from '@/lib/export/message-card-layout';
import type { CardSource, CardVisual } from '@/lib/export/message-card-paint';
import type { ScrollPlan } from '@/lib/export/message-card-scroll';

/**
 * **CE QUE L'ATELIER PEINT, ET QUAND** (#25965) — le peintre et les polices
 * qu'il réveille se chargent À LA DEMANDE : le fil n'en paie rien. Ces portes
 * sont aussi les seules que les témoins remplacent.
 *
 * L'aperçu montré reste à l'écran jusqu'à ce que le suivant soit prêt : aucun
 * réglage ne fait clignoter la carte. Pendant qu'un visuel se cadre, la carte
 * se peint en direct dans un canvas ; l'image à livrer, plus lourde, attend que
 * le doigt se pose.
 */
type Sources = readonly (CardSource | null)[];

export type PaintedPreview = {
  readonly blob: Blob;
  readonly truncated: boolean;
  readonly width?: number;
  readonly height?: number;
  readonly regions?: readonly CardRegion[];
  readonly visuals?: readonly CardVisual[];
};

export type Painter = (input: MessageCardInput, sources: Sources) => Promise<PaintedPreview | null>;
export type LivePainter = (canvas: HTMLCanvasElement, input: MessageCardInput, width: number, sources: Sources) => Promise<boolean>;
export type Thumbnailer = (input: MessageCardInput, width: number, sources: Sources) => Promise<Blob | null>;
/** Les hauteurs de la carte qui défile (#18671) — `null` : elle tient dans son format. */
export type ScrollMeasurer = (input: MessageCardInput, sources: Sources) => Promise<{ readonly contentHeight: number; readonly viewportHeight: number } | null>;
/** La vidéo d'une carte qui défile ou posée sur une vidéo choisie (#18671, #18672). */
export type LivingRecorder = (params: {
  readonly input: MessageCardInput;
  readonly sources: Sources;
  readonly plan: ScrollPlan | null;
  readonly durationMs: number;
  readonly backdropVideoUrl: string | null;
}) => Promise<Blob | null>;
export type LinkPreviewLoader = (url: string) => Promise<ImagerLinkPreview | null>;
export type Deliverer = (blob: Blob, fileName: string, intent: MessageCardIntent) => Promise<MessageCardDelivery>;

export const defaultPainter: Painter = async (input, sources) => (await import('@/lib/export/message-card-paint')).renderMessageCard(input, document, sources);
export const defaultLivePainter: LivePainter = async (canvas, input, width, sources) => (await import('@/lib/export/message-card-paint')).drawMessageCard(canvas, input, width, sources);
export const defaultThumbnailer: Thumbnailer = async (input, width, sources) => (await import('@/lib/export/message-card-paint')).renderMessageCardThumbnail(input, width, document, sources);
export const defaultScrollMeasurer: ScrollMeasurer = async (input, sources) => (await import('@/lib/export/message-card-paint')).measureCardScroll(input, document, sources);
export const defaultLivingRecorder: LivingRecorder = async (params) => (await import('@/lib/export/message-card-motion')).recordLivingCard(params);
export const defaultLinkPreviewLoader: LinkPreviewLoader = async (url) => (await import('@/lib/export/imager-link-preview')).loadImagerLinkPreview(url);
/* La livraison (galerie, partage, téléchargement) est un `import()` : `budgets.json › story_export`
   interdit qu'un écran l'importe statiquement. */
export const defaultDeliverer: Deliverer = async (blob, fileName, intent) => (await import('@/lib/export/deliver-message-card')).deliverMessageCard(blob, fileName, intent);

/** Sur iOS le partage exige l'activation du geste : ses portes se chargent pendant que la carte se peint. */
export function preloadDelivery(): void {
  void import('@/lib/export/deliver-message-card').catch(() => undefined);
  void import('@/lib/media/deliver-file').catch(() => undefined);
}

/**
 * Une carte à peindre : son entrée, ses pixels, et la clé qui les nomme toutes
 * deux. `base` est cette clé SANS les cadrages : deux cartes de même base ne
 * diffèrent que par un geste de cadrage, et l'aperçu en direct suffit à les montrer.
 */
export type CardJob = { readonly key: string; readonly base: string; readonly input: MessageCardInput; readonly sources: Sources; readonly slots: readonly string[] };

export type PaintedCard = {
  readonly key: string;
  readonly base: string;
  readonly blob: Blob;
  readonly url: string;
  readonly truncated: boolean;
  readonly width: number;
  readonly height: number;
  readonly regions: readonly CardRegion[];
  readonly visuals: readonly CardVisual[];
  /** Ce que chaque rang peignait — un visuel de l'aperçu se nomme par lui, même quand la carte a changé depuis. */
  readonly slots: readonly string[];
};

const CARD_SIDE = 1080;

const useLatest = <T,>(value: T): RefObject<T> => {
  const latest = useRef(value);
  latest.current = value;
  return latest;
};

export function usePaintedCard(job: CardJob, ports: { readonly paint: Painter; readonly createObjectURL: (blob: Blob) => string; readonly revokeObjectURL: (url: string) => void }): { readonly painted: PaintedCard | null; readonly failed: boolean } {
  const [painted, setPainted] = useState<PaintedCard | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useLatest({ job, ports });
  const shown = useRef<string | null>(null);
  useEffect(() => {
    let live = true;
    const { input, sources, slots, base } = latest.current.job;
    setFailed(false);
    void latest.current.ports
      .paint(input, sources)
      .catch(() => null)
      .then((card) => {
        if (!live) return;
        if (card === null) {
          setFailed(true);
          return;
        }
        const url = latest.current.ports.createObjectURL(card.blob);
        if (shown.current !== null) latest.current.ports.revokeObjectURL(shown.current);
        shown.current = url;
        setPainted({ key: job.key, base, blob: card.blob, url, truncated: card.truncated, width: card.width ?? CARD_SIDE, height: card.height ?? CARD_SIDE, regions: card.regions ?? [], visuals: card.visuals ?? [], slots });
      });
    return () => {
      live = false;
    };
  }, [job.key, latest]);
  useEffect(
    () => () => {
      if (shown.current !== null) latest.current.ports.revokeObjectURL(shown.current);
      shown.current = null;
    },
    [latest],
  );
  return { painted, failed };
}

/** Trop longue pour son format, la carte peut DÉFILER en vidéo (#18671) : sa hauteur entière se mesure une fois par carte. */
export function useCardScroll(job: CardJob, measure: ScrollMeasurer): { readonly contentHeight: number; readonly viewportHeight: number } | null {
  const [scroll, setScroll] = useState<{ readonly key: string; readonly contentHeight: number; readonly viewportHeight: number } | null>(null);
  const latest = useLatest({ job, measure });
  useEffect(() => {
    let live = true;
    void latest.current
      .measure(latest.current.job.input, latest.current.job.sources)
      .catch(() => null)
      .then((heights) => {
        if (live) setScroll(heights === null ? null : { key: job.key, ...heights });
      });
    return () => {
      live = false;
    };
  }, [job.key, latest]);
  return scroll !== null && scroll.key === job.key ? scroll : null;
}

/** Le doigt s'est posé : au bout de ce silence, l'image à livrer se peint. */
const SETTLE_MS = 160;

export function useSettledFramings(framings: Readonly<Record<string, CardFraming>>): Readonly<Record<string, CardFraming>> {
  const [settled, setSettled] = useState(framings);
  useEffect(() => {
    if (settled === framings) return undefined;
    const timer = setTimeout(() => setSettled(framings), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [framings, settled]);
  return settled;
}

const LIVE_MAX_WIDTH = 1080;

/**
 * La carte en direct : une peinture à la fois, jamais une file. Un geste plus
 * rapide que le peintre saute les états intermédiaires et montre le dernier.
 * `true` une fois la première image peinte : le canvas ne se montre qu'alors.
 */
export function useLiveCard(canvas: RefObject<HTMLCanvasElement | null>, job: CardJob, active: boolean, draw: LivePainter): boolean {
  const [shown, setShown] = useState(false);
  const latest = useLatest({ job, draw, active });
  const busy = useRef(false);
  useEffect(() => {
    if (!active) {
      setShown(false);
      return;
    }
    const element = canvas.current;
    if (busy.current || element === null) return;
    const paint = async (key: string): Promise<void> => {
      const { job: wanted, draw: painter } = latest.current;
      const width = Math.min(LIVE_MAX_WIDTH, Math.max(1, Math.round(element.clientWidth * (window.devicePixelRatio || 1))));
      const done = await painter(element, wanted.input, width, wanted.sources).catch(() => false);
      if (!done || !latest.current.active) return;
      setShown(true);
      if (latest.current.job.key !== key) await paint(latest.current.job.key);
    };
    busy.current = true;
    void paint(job.key).finally(() => {
      busy.current = false;
    });
  }, [active, job.key, canvas, latest]);
  return active && shown;
}

export type LinkPreviewState = { readonly preview: ImagerLinkPreview | null; readonly settled: boolean };

const NO_LINK: LinkPreviewState = { preview: null, settled: true };

/** L'aperçu du lien arrive APRÈS la première image, jamais avant : il l'enrichit, il ne la retient pas. */
export function useLinkPreview(url: string | null, load: LinkPreviewLoader): LinkPreviewState {
  const [found, setFound] = useState<{ readonly url: string; readonly preview: ImagerLinkPreview | null } | null>(null);
  const latest = useLatest(load);
  useEffect(() => {
    if (url === null) return undefined;
    let live = true;
    void latest
      .current(url)
      .catch(() => null)
      .then((preview) => {
        if (live) setFound({ url, preview });
        else preview?.dispose();
      });
    return () => {
      live = false;
    };
  }, [url, latest]);
  useEffect(() => () => found?.preview?.dispose(), [found]);
  return useMemo(() => (url === null ? NO_LINK : found?.url === url ? { preview: found.preview, settled: true } : { preview: null, settled: false }), [url, found]);
}
