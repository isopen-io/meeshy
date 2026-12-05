import { Fragment, useEffect, useId, useState, type ReactNode } from 'react';

import { GlyphSvg } from '@/components/glyph';
import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { SECTION_CARD_STYLE, SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { settingsBlocksIn, type SettingsBlock, type SettingsBlockId } from '@/lib/settings/strata';
import { impact } from '@/lib/view/haptics';
import { layerMotion, useLayerPresence } from '@/lib/view/layer-presence';

import '@/styles/kit-motion.css';
import '@/styles/settings-caret.css';

/**
 * **LES RÉGLAGES EN DEUX STRATES** (#18593) — miroir de `SettingsView` +
 * `SettingsAnnexFold` (iOS, #18589). L'écran remet un nœud par bloc ; cette
 * composition les range selon la loi (`lib/settings/strata.ts`) : la vie de
 * Meeshy, UN pli « Annexes », puis le pied. Un bloc `null` (pas de session,
 * pas de droit) ne laisse aucune trace.
 *
 * Le pli est replié à chaque ouverture de l'écran (l'état ne vit que le temps
 * de l'écran), et il s'ouvre déplié quand l'adresse désigne un réglage qui vit
 * dessous (`annexUnfoldedFor`). Replié, les annexes ne sont PAS montées : le pli
 * nomme ce qu'il contient, sans rien cacher qu'un lecteur d'écran traverserait.
 * Ce que les annexes chargent à la demande se PRÉPARE dès l'ouverture
 * (`prepareAnnex`), en ligne : un pli déplié hors ligne après un rechargement
 * garde ainsi sa bascule locale (#9898).
 */

const ANNEX_TITLES: Readonly<Partial<Record<SettingsBlockId, InterfaceCatalogKey>>> = {
  interfaceFeatures: 'settings.section.interface_features',
  dataStorage: 'settings.section.data_storage',
  about: 'settings.section.about',
};

const annexSummary = (language: InterfaceLanguage): string =>
  settingsBlocksIn('annex')
    .flatMap((block) => {
      const key = ANNEX_TITLES[block.id];
      return key === undefined ? [] : [translate(language, key)];
    })
    .join(' · ');

type Blocks = Readonly<Record<SettingsBlockId, ReactNode>>;

function Stratum({ blocks, of }: { readonly blocks: Blocks; readonly of: readonly SettingsBlock[] }) {
  return (
    <>
      {of.map((block) => (
        <Fragment key={block.id}>{blocks[block.id]}</Fragment>
      ))}
    </>
  );
}

function AnnexFold({
  language,
  unfolded,
  controls,
  onToggle,
}: {
  readonly language: InterfaceLanguage;
  readonly unfolded: boolean;
  readonly controls: string;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type="button"
      data-settings-annex
      aria-expanded={unfolded}
      aria-controls={controls}
      onClick={() => {
        impact('light');
        onToggle();
      }}
      className="btn-press flex w-full items-center gap-3 rounded-card px-3.5 py-2.5 text-start focus-visible:outline-2"
      style={{ ...SECTION_CARD_STYLE, minHeight: 52, outlineColor: 'var(--color-ios-brand)' }}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-body font-semibold" style={{ color: SECTION_INK }}>
          {translate(language, 'settings.annex.title')}
        </span>
        <span className="text-caption" style={{ color: SECTION_INK_2 }}>
          {annexSummary(language)}
        </span>
      </span>
      <span aria-hidden="true" className="settings-caret shrink-0 rtl:-scale-x-100" {...(unfolded ? { 'data-open': '' } : {})} style={{ color: SECTION_INK_2 }}>
        <GlyphSvg glyph={SETTINGS_GLYPHS.caretRight} size={12} />
      </span>
    </button>
  );
}

export function SettingsStrata({
  language,
  blocks,
  initiallyUnfolded,
  prepareAnnex,
}: {
  readonly language: InterfaceLanguage;
  readonly blocks: Blocks;
  readonly initiallyUnfolded: boolean;
  readonly prepareAnnex?: (language: InterfaceLanguage) => Promise<unknown>;
}) {
  const [unfolded, setUnfolded] = useState(initiallyUnfolded);
  const regionId = useId();
  const annex = useLayerPresence(unfolded ? true : null);
  useEffect(() => {
    prepareAnnex?.(language).catch(() => undefined);
  }, [language, prepareAnnex]);
  return (
    <>
      <Stratum blocks={blocks} of={settingsBlocksIn('life')} />
      <AnnexFold language={language} unfolded={unfolded} controls={regionId} onToggle={() => setUnfolded((current) => !current)} />
      <div id={regionId} data-settings-annex-region className="grid gap-6 empty:hidden">
        {annex.value === null ? null : (
          <div {...layerMotion(annex.leaving)} className="grid gap-6">
            <Stratum blocks={blocks} of={settingsBlocksIn('annex')} />
          </div>
        )}
      </div>
      <Stratum blocks={blocks} of={settingsBlocksIn('footer')} />
    </>
  );
}
