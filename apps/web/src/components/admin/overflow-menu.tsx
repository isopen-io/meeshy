import { useState } from 'react';

import { Sheet } from '@/components/sheet';
import { translateAdmin, type AdminLanguage } from '@/lib/i18n-admin-catalog';

import { AdminGlyph, type AdminGlyphName } from './admin-glyph';
import { AdminButton } from './button';

export type AdminOverflowItem = {
  readonly id: string;
  readonly label: string;
  readonly tone?: 'secondary' | 'danger';
  readonly glyph?: AdminGlyphName;
  readonly disabled?: boolean;
  readonly data?: Readonly<Record<`data-${string}`, string>>;
  readonly onSelect: () => void;
};

/**
 * **LE ⋯ DE L'ADMINISTRATION** (#25402) — au repos, l'écran porte l'action
 * nominale ; le rare et le destructif vivent derrière un seul bouton ⋯, qui
 * ouvre une feuille d'actions. Le destructif s'y range en dernier, au ton du
 * danger, et garde sa propre confirmation : choisir ferme la feuille, puis
 * l'hôte ouvre la sienne.
 */
export function AdminOverflowMenu({
  language,
  label,
  title,
  items,
  disabled = false,
  anchor,
}: {
  readonly language: AdminLanguage;
  readonly label: string;
  readonly title?: string;
  readonly items: readonly AdminOverflowItem[];
  readonly disabled?: boolean;
  readonly anchor?: string;
}) {
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  const ordered = [...items.filter((item) => item.tone !== 'danger'), ...items.filter((item) => item.tone === 'danger')];
  return (
    <>
      <AdminButton size="icon" label={label} popup="dialog" disabled={disabled} data={{ 'data-admin-overflow': anchor ?? '' }} onClick={() => setOpen(true)}>
        <AdminGlyph name="dotsThree" size={20} />
      </AdminButton>
      {open ? (
        <Sheet title={title ?? translateAdmin(language, 'admin.kit.more')} presentation="centered" bodyAs="div" closeLabel={translateAdmin(language, 'admin.kit.close')} onClose={() => setOpen(false)}>
          <div data-admin-overflow-sheet className="grid gap-3 px-5 pb-5 pt-2">
            {ordered.map((item) => (
              <AdminButton
                key={item.id}
                size="lg"
                tone={item.tone ?? 'secondary'}
                disabled={item.disabled ?? false}
                data={{ ...item.data, 'data-admin-overflow-item': item.id }}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
              >
                {item.glyph === undefined ? null : <AdminGlyph name={item.glyph} size={18} />}
                {item.label}
              </AdminButton>
            ))}
          </div>
        </Sheet>
      ) : null}
    </>
  );
}
