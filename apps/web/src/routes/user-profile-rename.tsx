import { useState } from 'react';

import { ContactRenameDialog } from '@/components/contact-rename-dialog';
import { GlyphSvg } from '@/components/glyph';
import { PROFILE_GLYPHS } from '@/components/glyphs-profile';
import { SECTION_CARD_STYLE } from '@/components/grouped-section';
import type { FriendActionOutcome } from '@/lib/api/friend-actions';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useCirclesCatalog } from '@/lib/use-circles-catalog';

import { BRAND, FOCUS, INK } from './user-profile-style';

/**
 * **RENOMMER DEPUIS LA FICHE** (#21417) — la même modale et les mêmes mots que
 * « Mes cercles ». Le geste est optimiste chez `performRenameContact` ; un
 * échec ou un hors-ligne se dit ICI, sous le bouton qui l'a tenté.
 */
export function ProfileRenameRow({
  language,
  contactName,
  profileName,
  onRename,
}: {
  readonly language: InterfaceLanguage;
  readonly contactName: string | null;
  readonly profileName: string;
  readonly onRename: (name: string | null) => Promise<FriendActionOutcome>;
}) {
  const ready = useCirclesCatalog(language);
  const [renaming, setRenaming] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  if (!ready) return null;
  const save = (name: string | null): void => {
    setRenaming(false);
    setNotice(null);
    void onRename(name).then((outcome) => {
      if (outcome !== 'done') setNotice(translateCircles(language, outcome === 'offline' ? 'circles.rename.offline' : 'circles.rename.failed'));
    });
  };
  return (
    <div className="grid gap-1.5">
      <button
        type="button"
        data-profile-rename=""
        aria-haspopup="dialog"
        onClick={() => {
          setNotice(null);
          setRenaming(true);
        }}
        className={`btn-press flex w-full items-center gap-3 rounded-card px-4 text-start text-body font-semibold ${FOCUS}`}
        style={{ ...SECTION_CARD_STYLE, minHeight: 48, color: INK, outlineColor: BRAND }}
      >
        <span aria-hidden="true" className="grid place-items-center" style={{ color: BRAND }}>
          <GlyphSvg glyph={PROFILE_GLYPHS.pencilSimple} size={16} />
        </span>
        {translateCircles(language, 'circles.rename.action')}
      </button>
      {notice === null ? null : (
        <p role="alert" data-profile-rename-notice="" className="px-1 text-caption" style={{ color: 'var(--color-error)' }}>
          {notice}
        </p>
      )}
      {renaming ? (
        <ContactRenameDialog language={language} contactName={contactName} profileName={profileName} onSave={save} onCancel={() => setRenaming(false)} />
      ) : null}
    </div>
  );
}
