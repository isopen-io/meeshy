import { useRef, type KeyboardEvent } from 'react';

import { arrowTarget } from '@/lib/appearance/picker-model';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import type { AppearanceReadingMode } from '@/lib/reading-mode/appearance-reading-mode';

import { Glyph } from './glyph';
import { PickerSection } from './appearance-picker-parts';

/** Un titre grisé reste lisible : AA dans les deux schémas, gardé par `check-reading-mode.mjs` (#5788). */
const DISABLED_TITLE_OPACITY = 0.65;

type Choice = {
  readonly key: string;
  readonly title: string;
  readonly subtitle: string | null;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChoose: () => void;
};

/**
 * **« AFFICHAGE DES MESSAGES »** (#24154, miroir iOS
 * `ConversationReadingModeSection`) — le mode du fil quitte l'en-tête et se
 * choisit ici, avec le fond. « Automatique » d'abord, puis les cinq modes du
 * catalogue partagé avec la liste ; un mode indisponible reste listé, grisé,
 * avec sa raison. Un `radiogroup` à un seul arrêt de tabulation, les flèches
 * déplacent et choisissent, chaque cible mesure au moins 44 pt.
 */
export function AppearanceReadingModeSection({ readingMode, title }: { readonly readingMode: AppearanceReadingMode; readonly title: string }) {
  const group = useRef<HTMLDivElement | null>(null);
  const language = currentInterfaceLanguage();
  const choices: readonly Choice[] = [
    { key: 'auto', title: translate(language, 'readingMode.auto'), subtitle: null, checked: readingMode.isAuto, disabled: false, onChoose: readingMode.onAuto },
    ...readingMode.rows.map((row) => ({
      key: row.mode,
      title: row.title,
      subtitle: row.isAvailable ? row.subtitle : (row.reason ?? row.subtitle),
      checked: !readingMode.isAuto && row.isCurrent,
      disabled: !row.isAvailable,
      onChoose: () => readingMode.onSelect(row.mode),
    })),
  ];
  const checkedIndex = choices.findIndex((choice) => choice.checked);
  const tabbable = checkedIndex === -1 ? 0 : checkedIndex;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const origin = (event.target as HTMLElement).closest<HTMLElement>('[role="radio"]');
    const from = origin === null ? tabbable : Number(origin.dataset['index'] ?? tabbable);
    const next = arrowTarget({ count: choices.length, index: from, key: event.key, rtl: false });
    if (next === null) return;
    event.preventDefault();
    const target = choices[next];
    if (target === undefined || target.disabled) return;
    target.onChoose();
    group.current?.querySelector<HTMLElement>(`[role="radio"][data-index="${next}"]`)?.focus();
  };

  return (
    <PickerSection title={title} marker="data-appearance-reading-mode">
      <div ref={group} role="radiogroup" aria-label={title} onKeyDown={onKeyDown} className="mx-4 flex flex-col overflow-hidden rounded-card" style={{ backgroundColor: 'var(--color-ios-card)' }}>
        {choices.map((choice, index) => (
          <button
            key={choice.key}
            type="button"
            role="radio"
            aria-checked={choice.checked}
            aria-disabled={choice.disabled}
            tabIndex={index === tabbable ? 0 : -1}
            data-index={index}
            data-reading-mode-choice={choice.key}
            onClick={choice.disabled ? undefined : choice.onChoose}
            className="flex w-full items-start gap-3 px-3 py-2 text-start active:opacity-80 focus-visible:outline-2 focus-visible:-outline-offset-2"
            style={{ minHeight: 44, outlineColor: 'var(--accent)' }}
          >
            <span className="mt-0.5 w-4 shrink-0" style={{ color: 'var(--accent)' }} aria-hidden>
              {choice.checked ? <Glyph name="check" size={14} /> : null}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-title font-semibold" style={{ color: 'var(--color-ios-ink)', opacity: choice.disabled ? DISABLED_TITLE_OPACITY : 1 }}>
                {choice.title}
              </span>
              {choice.subtitle === null ? null : (
                <span className="block text-mini" style={{ color: 'var(--color-ios-ink-2)' }}>
                  {choice.subtitle}
                </span>
              )}
            </span>
          </button>
        ))}
      </div>
    </PickerSection>
  );
}
