import type { ComponentProps } from 'react';

import type { MessageCardDelivery } from '@/lib/export/deliver-message-card';
import type { CardClipWindow } from '@/lib/export/imager-clip';
import type { ImagerFacet, ImagerSection } from '@/lib/export/imager-facets';
import { sectionOf } from '@/lib/export/imager-facets';
import { INITIAL_MESSAGE_CARD_FORMAT, MESSAGE_CARD_FORMAT_KEY } from '@/lib/export/message-card-format';
import type { MessageCardInput } from '@/lib/export/message-card-layout';
import type { CardSource, CardVisual } from '@/lib/export/message-card-paint';
import type { MessageCardSubject } from '@/lib/export/message-card-subject';
import type { SafeStorage } from '@/lib/storage';
import { MessageExportSheet } from '@/routes/thread-export-sheet';

import type { createActMounter } from './act-mount';

/**
 * LE BANC DE L'ATELIER « IMAGER » (#25965) — la feuille montée avec ses portes
 * remplacées : le peintre rend un aperçu 1080 × 1080 dont les zones et les
 * visuels sont connus, la livraison et les annonces s'enregistrent.
 */
type Mounter = ReturnType<typeof createActMounter>;
type Ports = ComponentProps<typeof MessageExportSheet>;

export const messageSubject: MessageCardSubject = {
  quoted: { author: 'Awa', text: 'On se retrouve où ce soir ?', handle: 'awa' },
  reply: { author: 'Jacques', text: 'Chez Lina, à 20 h !', handle: 'jacques' },
  sentAt: new Date('2026-09-28T18:30:00.000Z'),
  quotedAt: new Date('2026-09-28T18:29:00.000Z'),
  media: [],
};

export const photosSubject = (...ids: readonly string[]): MessageCardSubject => ({
  ...messageSubject,
  media: ids.map((id, index) => ({
    id,
    card: { kind: 'image', width: 800, height: 800 },
    url: `/${id}.jpg`,
    mimeType: 'image/jpeg',
    posterUrl: null,
    author: index === 1 ? { name: 'Awa', handle: 'awa', quoted: true } : { name: 'Jacques', handle: 'jacques', quoted: false },
  })),
});

export const memoryStorage = (initial: Record<string, string> = {}): SafeStorage & { readonly entries: Map<string, string> } => {
  const entries = new Map(Object.entries(initial));
  return {
    entries,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, value);
    },
    removeItem: (key) => {
      entries.delete(key);
    },
  };
};

export const storedFormat = (format: object) => memoryStorage({ [MESSAGE_CARD_FORMAT_KEY]: JSON.stringify({ ...INITIAL_MESSAGE_CARD_FORMAT, ...format }) });

export type SheetOptions = Partial<Pick<Ports, 'loadSources' | 'recordMotion' | 'loadClip' | 'playClip' | 'sealed' | 'loadLinkPreview' | 'random' | 'content' | 'preparing' | 'exportLanguages' | 'storage' | 'quick' | 'subject'>> & {
  readonly delivery?: MessageCardDelivery;
  readonly paintFails?: boolean;
  readonly title?: string | null;
  readonly visuals?: readonly CardVisual[];
  readonly scrollHeights?: { readonly contentHeight: number; readonly viewportHeight: number };
};

export type SheetHarness = {
  readonly painted: MessageCardInput[];
  readonly paintedSources: (readonly (CardSource | null)[])[];
  readonly live: MessageCardInput[];
  readonly delivered: string[];
  readonly intents: string[];
  readonly announced: string[];
  readonly thumbnails: string[];
  /** Les exports animés demandés au moteur. */
  readonly films: { readonly output: string; readonly item: string | null; readonly window: CardClipWindow | null; readonly durationMs: number; readonly scrollDuration: number | null; readonly backdropVideoUrl: string | null }[];
  readonly closed: { count: number };
};

export function imagerSheetBench(mounter: Mounter) {
  const mountSheet = async (options: SheetOptions = {}) => {
    const harness: SheetHarness = { painted: [], paintedSources: [], live: [], delivered: [], intents: [], announced: [], thumbnails: [], films: [], closed: { count: 0 } };
    const { delivery, paintFails, title, visuals, scrollHeights, subject, loadSources, storage, random, loadLinkPreview, recordMotion, loadClip, playClip, ...ports } = options;
    const host = await mounter.mount(
      <MessageExportSheet
        sealed={false}
        {...ports}
        subject={subject ?? messageSubject}
        handle="jacques"
        conversationTitle={title === undefined ? 'Soirée de lancement' : title}
        random={random ?? (() => 0)}
        storage={storage ?? memoryStorage()}
        loadSources={loadSources ?? (async () => ({ sources: [], failed: [], dispose: () => undefined }))}
        loadLinkPreview={loadLinkPreview ?? (async () => null)}
        measureScroll={async () => scrollHeights ?? null}
        loadBackdrop={async () => ({ width: 1200, height: 800 }) as unknown as CardSource}
        loadClip={loadClip ?? (async () => ({ url: 'blob:clip', durationS: null, dispose: () => undefined }))}
        playClip={playClip ?? (async () => true)}
        recordMotion={async (film) => {
          const { output, clip, durationMs, plan, backdropVideoUrl } = film;
          harness.films.push({ output, item: clip?.item.id ?? null, window: clip?.window ?? null, durationMs, scrollDuration: plan?.scrollDuration ?? null, backdropVideoUrl });
          return recordMotion === undefined ? new Blob(['film'], { type: output === 'gif' ? 'image/gif' : 'video/mp4' }) : recordMotion(film);
        }}
        announce={(message) => harness.announced.push(message)}
        onClose={() => {
          harness.closed.count += 1;
        }}
        paint={async (input, sources) => {
          harness.painted.push(input);
          harness.paintedSources.push(sources);
          return paintFails === true
            ? null
            : {
                blob: new Blob([input.template], { type: 'image/png' }),
                truncated: false,
                width: 1080,
                height: 1080,
                visuals: visuals ?? [],
                regions: [
                  ...(input.title == null ? [] : [{ part: 'header' as const, x: 96, y: 150, width: 888, height: 46 }]),
                  ...(input.quoted === null ? [] : [{ part: 'quote' as const, x: 96, y: 300, width: 888, height: 120 }, { part: 'link' as const, x: 96, y: 420, width: 888, height: 132 }]),
                  { part: 'reply' as const, x: 96, y: 552, width: 888, height: 200 },
                  ...((input.media ?? []).length === 0 ? [] : [{ part: 'media' as const, x: 0, y: 0, width: 1080, height: 280 }]),
                  ...(input.webLink == null ? [] : [{ part: 'webLink' as const, x: 96, y: 780, width: 888, height: 184 }]),
                ],
              };
        }}
        paintLive={async (_canvas, input) => {
          harness.live.push(input);
          return true;
        }}
        deliver={async (_blob, fileName, intent) => {
          harness.delivered.push(fileName);
          harness.intents.push(intent);
          return delivery ?? 'gallery';
        }}
        thumbnail={async (input) => {
          harness.thumbnails.push(input.template);
          return new Blob([input.template]);
        }}
        createObjectURL={() => 'blob:card'}
        revokeObjectURL={() => undefined}
      />,
    );
    await mounter.settle();
    await mounter.settle();
    return { host, harness };
  };

  const tap = async (host: HTMLElement, selector: string) => {
    const target = host.querySelector<HTMLElement>(selector);
    if (target === null) throw new Error(`introuvable : ${selector}`);
    await mounter.click(target);
    await mounter.settle();
  };
  const openSection = (host: HTMLElement, section: ImagerSection) => tap(host, `[data-export-section="${section}"]`);
  const openFacet = async (host: HTMLElement, facet: ImagerFacet) => {
    await openSection(host, sectionOf(facet));
    if (host.querySelector(`[data-export-facet="${facet}"]`) !== null) await tap(host, `[data-export-facet="${facet}"]`);
    if (openedFacet(host) !== facet) throw new Error(`facette non offerte : ${facet}`);
  };
  return { mountSheet, tap, openSection, openFacet };
}

export const openedFacet = (host: HTMLElement): string | null => host.querySelector('[data-export-open-facet]')?.getAttribute('data-export-open-facet') ?? null;
export const sectionsOf = (host: HTMLElement): readonly (string | null)[] => [...host.querySelectorAll('[data-export-section]')].map((node) => node.getAttribute('data-export-section'));
export const facetsOf = (host: HTMLElement): readonly (string | null)[] => [...host.querySelectorAll('[data-export-facet]')].map((node) => node.getAttribute('data-export-facet'));
export const valuesOf = (host: HTMLElement, probe: string): readonly (string | null)[] => [...host.querySelectorAll(`[data-export-${probe}]`)].map((node) => node.getAttribute(`data-export-${probe}`));
export const isChecked = (host: HTMLElement, probe: string, value: string): boolean => {
  const node = host.querySelector(`[data-export-${probe}="${value}"]`);
  return node?.getAttribute('aria-checked') === 'true' || node?.getAttribute('aria-pressed') === 'true';
};
