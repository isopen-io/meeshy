import type { ReactNode } from 'react';

import { STICKER_PACK_LIMITS } from '@meeshy/shared/types/sticker-pack';

import { translateStickerPacks } from '@/lib/i18n-sticker-packs-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { StickerPackProblemKey } from '@/lib/sticker-packs/draft';

/**
 * **CE QUE LES PARTIES DE L'ÉDITEUR DE PACK ONT EN COMMUN** (#9141, #22860, #22861) — l'accent, le champ, la
 * liste des problèmes. Écrits une fois : l'éditeur, la rangée du film et les stickers à deux les lisent ici.
 */

/**
 * L'accent de l'éditeur. Dans une conversation, c'est le sien ; ouvert depuis les réglages, aucune conversation
 * ne le pose, et il retombe sur la couleur de marque : un bouton n'est jamais écrit en blanc sur du vide.
 */
export const PACK_EDITOR_ACCENT = 'var(--accent, var(--color-ios-brand))';

export const PACK_EDITOR_TINT = { backgroundColor: `color-mix(in srgb, ${PACK_EDITOR_ACCENT} 14%, transparent)`, color: 'var(--color-ios-ink)' } as const;

export const PACK_EDITOR_INPUT = 'min-h-11 rounded-xl px-3 text-body';
export const PACK_EDITOR_INPUT_STYLE = { backgroundColor: 'var(--color-ios-fill)', color: 'var(--color-ios-ink)' } as const;

export function Field({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
      <span>{label}</span>
      {children}
    </label>
  );
}

/**
 * Le texte d'un problème. Le refus du nombre de stickers dit les bornes de `STICKER_PACK_LIMITS`, celles que
 * la passerelle applique, écrites dans la langue de l'interface (#23144) : une borne recopiée dans un
 * catalogue y disait encore « 120 » quand la loi admettait 1 000 stickers.
 */
export function stickerPackProblemText(language: InterfaceLanguage, key: StickerPackProblemKey): string {
  if (key !== 'stickerPacks.problem.count') return translateStickerPacks(language, key);
  const number = new Intl.NumberFormat(language);
  return translateStickerPacks(language, key, { min: number.format(STICKER_PACK_LIMITS.minItems), max: number.format(STICKER_PACK_LIMITS.maxItems) });
}

export function ProblemList({ keys, language }: { readonly keys: readonly StickerPackProblemKey[]; readonly language: InterfaceLanguage }) {
  if (keys.length === 0) return null;
  return (
    <ul data-pack-problems className="flex flex-col gap-0.5 text-caption" style={{ color: 'var(--ios-error)' }}>
      {keys.map((key) => (
        <li key={key}>{stickerPackProblemText(language, key)}</li>
      ))}
    </ul>
  );
}
