import type { KeyboardEvent, ReactNode } from 'react';

import { Glyph, GlyphSvg } from '@/components/glyph';
import { EXPORT_CARD_GLYPHS } from '@/components/glyphs-export-card';
import { kitRadioKeyTarget } from '@/components/kit/kit-radio-focus';
import { MeeshyChipRow } from '@/components/kit/meeshy-chip-row';
import type { ImagerFacet, ImagerSection, ImagerSectionOffer } from '@/lib/export/imager-facets';
import { translateExportCard } from '@/lib/i18n-export-card-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { INFORM_FADE, layerMotion } from '@/lib/view/layer-presence';

import { FACET_LABEL, SECTION_LABEL } from './thread-export-labels';

/**
 * **LE PLATEAU DE L'ATELIER** (#25965, `docs/product/imager-vue-finale.md`
 * § 1) — de haut en bas : la ligne de la facette ouverte, les facettes de la
 * section, les sections. Un réglage à la fois, et seulement ceux que la carte
 * montrée justifie.
 *
 * SA HAUTEUR NE CHANGE JAMAIS : passer d'une facette à l'autre ne déplace pas
 * l'aperçu qu'on est en train de régler. Une section à une seule facette rend
 * la place de ses puces à la ligne d'options. La ligne d'une autre facette
 * arrive en fondu (#18324).
 */
const OPTIONS_HEIGHT = 100;
const FACETS_HEIGHT = 48;

const SECTION_GLYPH: Readonly<Record<ImagerSection, ReactNode>> = {
  style: <GlyphSvg glyph={EXPORT_CARD_GLYPHS.palette} size={22} />,
  content: <GlyphSvg glyph={EXPORT_CARD_GLYPHS.listChecks} size={22} />,
  media: <GlyphSvg glyph={EXPORT_CARD_GLYPHS.images} size={22} />,
  link: <Glyph name="linkSimple" size={22} />,
  format: <GlyphSvg glyph={EXPORT_CARD_GLYPHS.frameCorners} size={22} />,
};

const isRtl = (element: HTMLElement): boolean => typeof getComputedStyle === 'function' && getComputedStyle(element).direction === 'rtl';

function SectionBar({ language, sections, open, onOpen }: { readonly language: InterfaceLanguage; readonly sections: readonly ImagerSection[]; readonly open: ImagerSection; readonly onOpen: (section: ImagerSection) => void }) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = kitRadioKeyTarget({ key: event.key, from: sections.indexOf(open), lastIndex: sections.length - 1, isRtl: isRtl(event.currentTarget) });
    const section = next === null ? undefined : sections[next];
    if (next === null || section === undefined) return;
    event.preventDefault();
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
    if (section !== open) onOpen(section);
  };
  return (
    <div role="tablist" aria-label={translateExportCard(language, 'export.card.title')} data-export-sections="" onKeyDown={onKeyDown} className="grid grid-flow-col px-2" style={{ gridAutoColumns: 'minmax(0, 1fr)' }}>
      {sections.map((section) => {
        const current = section === open;
        return (
          <button
            key={section}
            type="button"
            role="tab"
            aria-selected={current}
            tabIndex={current ? 0 : -1}
            data-export-section={section}
            onClick={() => onOpen(section)}
            className="flex min-w-0 flex-col items-center justify-center gap-0.5 btn-press rounded-field px-1 py-1 focus-visible:outline-2 focus-visible:-outline-offset-2"
            style={{ minHeight: 52, color: current ? 'var(--color-ios-ink)' : 'var(--color-ios-ink-2)', backgroundColor: current ? 'color-mix(in srgb, var(--color-ios-ink) 9%, transparent)' : undefined }}
          >
            <span aria-hidden="true" className="grid place-items-center">
              {SECTION_GLYPH[section]}
            </span>
            <span className="max-w-full truncate text-mini" style={{ fontWeight: current ? 700 : 500 }}>
              {translateExportCard(language, SECTION_LABEL[section])}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function ImagerTray({
  language,
  offers,
  section,
  facet,
  onSection,
  onFacet,
  children,
}: {
  readonly language: InterfaceLanguage;
  readonly offers: readonly ImagerSectionOffer[];
  readonly section: ImagerSection;
  readonly facet: ImagerFacet;
  readonly onSection: (section: ImagerSection) => void;
  readonly onFacet: (facet: ImagerFacet) => void;
  /** La ligne de la facette ouverte. */
  readonly children: ReactNode;
}) {
  const facets = offers.find((offer) => offer.section === section)?.facets ?? [];
  const several = facets.length > 1;
  const name = translateExportCard(language, FACET_LABEL[facet]);
  return (
    <div data-export-tray="" className="flex flex-col">
      <div key={facet} role="group" aria-label={name} data-export-open-facet={facet} {...layerMotion(false, { ...INFORM_FADE, height: several ? OPTIONS_HEIGHT : OPTIONS_HEIGHT + FACETS_HEIGHT })} className="flex items-center overflow-hidden">
        {children}
      </div>
      {several ? (
        <div className="flex items-center" style={{ height: FACETS_HEIGHT }}>
          <MeeshyChipRow
            key={section}
            label={translateExportCard(language, SECTION_LABEL[section])}
            chips={facets.map((candidate) => ({ id: candidate, title: translateExportCard(language, FACET_LABEL[candidate]), probe: { 'data-export-facet': candidate } }))}
            selection={[facet]}
            mode="single"
            semantics="tabs"
            surface="theme"
            size="compact"
            inset={12}
            className="w-full"
            onChange={(_next, tapped) => {
              const wanted = facets.find((candidate) => candidate === tapped);
              if (wanted !== undefined) onFacet(wanted);
            }}
          />
        </div>
      ) : null}
      <SectionBar language={language} sections={offers.map((offer) => offer.section)} open={section} onOpen={onSection} />
    </div>
  );
}
