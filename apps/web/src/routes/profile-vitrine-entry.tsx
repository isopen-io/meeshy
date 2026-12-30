import { memo } from 'react';

import { SECTION_INK } from '@/components/grouped-section';
import { GlyphSvg } from '@/components/glyph';
import { PROFILE_GLYPHS } from '@/components/glyphs-profile';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * « Voir comme… » (#18878) — une pilule posée SUR la bannière (#19342, planche `Main`), en face des médaillons
 * de jeu. Légère : la feuille et ses requêtes sont dans un autre chunk. Sa cible garde 44 px, sa surface est
 * opaque : elle se lit sur une photo comme sur la bannière vivante.
 */
export const VitrineEntry = memo(function VitrineEntry({ language, onOpen, onPrepare }: { readonly language: InterfaceLanguage; readonly onOpen: () => void; readonly onPrepare?: () => void }) {
  return (
    <button
      type="button"
      data-profile-vitrine-entry=""
      onPointerDown={onPrepare}
      onClick={onOpen}
      aria-description={translate(language, 'userProfile.vitrine.entry.hint')}
      className="btn-press absolute z-10 inline-flex items-center rounded-chip px-1.5 focus-visible:outline-2"
      style={{ insetInlineEnd: 0, top: 0, minHeight: 44, outlineColor: 'var(--color-ios-brand)' }}
    >
      <span className="inline-flex items-center gap-1.5 rounded-chip px-3 py-1.5 text-caption font-semibold" style={{ color: SECTION_INK, backgroundColor: 'var(--color-ios-card)' }}>
        {translate(language, 'userProfile.vitrine.entry.title')}
        <span aria-hidden="true">
          <GlyphSvg glyph={PROFILE_GLYPHS.caretRight} size={10} className="rotate-90" />
        </span>
      </span>
    </button>
  );
});
