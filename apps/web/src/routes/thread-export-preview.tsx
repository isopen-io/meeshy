import type { KeyboardEvent, ReactNode, RefObject } from 'react';

import type { CardBox } from '@/lib/export/message-card-framing';
import type { CardPart } from '@/lib/export/message-card-layout';
import { translateExportCard } from '@/lib/i18n-export-card-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { PART_LABEL } from './thread-export-labels';
import type { PaintedCard } from './thread-export-render';

/**
 * **L'APERÇU EST LE CONTRÔLE** (#25965) — la carte telle qu'elle partira, à la
 * plus grande taille que l'écran permet. Chaque partie peinte est une zone
 * qu'on touche pour ouvrir son réglage ; un visuel se glisse et se pince sur
 * place (`thread-export-framing.ts`).
 *
 * Pendant un cadrage, un canvas montre la carte en direct par-dessus l'image :
 * il s'efface quand l'image à livrer le rejoint, à l'identique.
 */
const percent = (value: number, of: number): string => `${(value / of) * 100}%`;

/** Le doigt ne vise pas au pixel : chaque zone déborde un peu de son texte. */
const ZONE_SLOP = 10;

const zoneStyle = (box: CardBox, card: { readonly width: number; readonly height: number }, slop: number) => ({
  left: `calc(${percent(box.x, card.width)} - ${slop}px)`,
  top: `calc(${percent(box.y, card.height)} - ${slop}px)`,
  width: `calc(${percent(box.width, card.width)} + ${2 * slop}px)`,
  height: `calc(${percent(box.height, card.height)} + ${2 * slop}px)`,
});

const HALO = { outline: '2px solid var(--color-on-media)', boxShadow: '0 0 0 4px color-mix(in srgb, var(--color-media-backdrop) 25%, transparent)' } as const;

export function ImagerPreview({
  language,
  painted,
  failed,
  ready,
  template,
  stage,
  live,
  liveShown,
  focus,
  framed,
  note,
  onPart,
  onKeyDown,
}: {
  readonly language: InterfaceLanguage;
  readonly painted: PaintedCard | null;
  readonly failed: boolean;
  readonly ready: boolean;
  readonly template: string;
  readonly stage: RefObject<HTMLDivElement | null>;
  readonly live: RefObject<HTMLCanvasElement | null>;
  readonly liveShown: boolean;
  readonly focus: CardPart | null;
  /** Le cadre du visuel qu'on cadre — `null` hors de la facette « Cadrage ». */
  readonly framed: CardBox | null;
  /** Le mot posé au bas de l'aperçu : l'export en cours, l'attente d'un média, l'invitation à toucher. */
  readonly note: ReactNode;
  readonly onPart: (part: CardPart) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}) {
  return (
    <>
      {painted === null ? null : (
        <img aria-hidden="true" alt="" src={painted.url} className="pointer-events-none absolute inset-0 h-full w-full object-cover" style={{ filter: 'blur(48px) saturate(1.5)', opacity: 0.45, transform: 'scale(1.25)' }} />
      )}
      <div className="absolute inset-x-5 inset-y-2" style={{ containerType: 'size' }}>
        <div className="grid h-full w-full place-items-center">
          {failed ? (
            <p role="alert" className="px-4 py-6 text-center text-caption" style={{ color: 'var(--color-danger)' }} data-export-failed="">
              {translateExportCard(language, 'export.announce.failed')}
            </p>
          ) : painted === null ? (
            <p className="px-4 py-6 text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
              {translateExportCard(language, 'export.card.rendering')}
            </p>
          ) : null}
          <div
            ref={stage}
            hidden={failed || painted === null}
            data-export-stage=""
            onKeyDown={onKeyDown}
            className="relative select-none"
            style={
              painted === null
                ? undefined
                : {
                    width: `min(100cqw, calc(100cqh * ${painted.width / painted.height}))`,
                    aspectRatio: `${painted.width} / ${painted.height}`,
                    touchAction: 'none',
                  }
            }
          >
            {painted === null ? null : (
              <>
                <button
                  type="button"
                  data-export-part="background"
                  aria-pressed={focus === 'background'}
                  aria-label={translateExportCard(language, PART_LABEL.background)}
                  onClick={() => onPart('background')}
                  className="absolute inset-0 block overflow-hidden rounded-bubble focus-visible:outline-2 focus-visible:outline-offset-4"
                  style={{ boxShadow: '0 18px 48px color-mix(in srgb, var(--color-media-backdrop) 35%, transparent)' }}
                >
                  <img src={painted.url} alt={translateExportCard(language, 'export.card.preview')} draggable={false} data-export-preview={ready ? template : ''} className="block h-full w-full" />
                </button>
                <canvas ref={live} aria-hidden="true" data-export-live={liveShown ? '' : undefined} className="pointer-events-none absolute inset-0 h-full w-full rounded-bubble" style={{ opacity: liveShown ? 1 : 0 }} />
                {painted.regions.map((region) => (
                  <button
                    key={region.part}
                    type="button"
                    data-export-part={region.part}
                    aria-pressed={focus === region.part}
                    aria-label={translateExportCard(language, PART_LABEL[region.part])}
                    onClick={() => onPart(region.part)}
                    className="absolute rounded-quote focus-visible:outline-2 focus-visible:outline-offset-2"
                    style={{ ...zoneStyle(region, painted, ZONE_SLOP), ...(focus === region.part && framed === null ? HALO : {}) }}
                  />
                ))}
                {framed === null ? null : <span aria-hidden="true" data-export-framed-box="" className="pointer-events-none absolute rounded-quote" style={{ ...zoneStyle(framed, painted, 0), ...HALO }} />}
              </>
            )}
          </div>
        </div>
      </div>
      {note}
    </>
  );
}
