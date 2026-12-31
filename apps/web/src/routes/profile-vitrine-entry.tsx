import { memo } from 'react';

import { SECTION_INK } from '@/components/grouped-section';
import { Glyph } from '@/components/glyph';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * « Voir comme… » (#18878) — un œil posé SUR la bannière (#19342, planche `Main`), en face des médaillons
 * de jeu ; son nom se dit au lecteur d'écran. Légère : la feuille et ses requêtes sont dans un autre chunk. Sa cible garde 44 px, sa surface est
 * opaque : elle se lit sur une photo comme sur la bannière vivante.
 */
export const VitrineEntry = memo(function VitrineEntry({ language, onOpen, onPrepare }: { readonly language: InterfaceLanguage; readonly onOpen: () => void; readonly onPrepare?: () => void }) {
  return (
    <button
      type="button"
      data-profile-vitrine-entry=""
      onPointerDown={onPrepare}
      onClick={onOpen}
      aria-label={translate(language, 'userProfile.vitrine.entry.title')}
      aria-description={translate(language, 'userProfile.vitrine.entry.hint')}
      className="btn-press absolute z-10 inline-grid place-items-center rounded-chip focus-visible:outline-2"
      style={{ insetInlineEnd: 0, top: 0, minHeight: 44, minWidth: 44, outlineColor: 'var(--color-ios-brand)' }}
    >
      <span className="grid size-8 place-items-center rounded-chip" style={{ color: SECTION_INK, backgroundColor: 'var(--color-ios-card)' }}>
        <Glyph name="eye" size={18} />
      </span>
    </button>
  );
});
