import { useState, type ReactNode } from 'react';

import { Sheet } from '@/components/sheet';
import { translateAdmin, type AdminLanguage } from '@/lib/i18n-admin-catalog';

import { AdminGlyph } from './admin-glyph';
import { AdminButton } from './button';
import { BRAND, EDGE, INK, INK2, SURFACE } from './tone';

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2';

const FIELD = { minHeight: 44, backgroundColor: SURFACE, border: `1px solid ${EDGE}`, color: INK, outlineColor: BRAND } as const;

/** Un choix d'une liste déroulante de filtre : la valeur que la passerelle lit, le mot que le lecteur lit. */
export type AdminOption = { readonly value: string; readonly label: string };

export type AdminToolbarFilter = {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  /**
   * La valeur qui vaut « rien n'est posé » (défaut `''`). Un contrôle dont l'état de repos n'est PAS
   * vide — un tri, qui a toujours une valeur — ne doit pas compter comme un filtre posé : sans cela
   * « Réinitialiser » s'affichait sur une liste intacte, et ne changeait rien.
   */
  readonly defaultValue?: string;
  readonly options: readonly AdminOption[];
  readonly onChange: (value: string) => void;
  /**
   * Une ancre de plus, posée À CÔTÉ de `data-admin-filter` : celle qu'un écran avait déjà publiée à
   * ses témoins avant de passer sur la barre du kit (`data-admin-user-conv-order`…). La migration
   * ne la retire pas — le contrat d'un écran ne change pas avec sa plomberie.
   */
  readonly anchor?: `data-${string}`;
};

/**
 * **LA BARRE D'UNE LISTE** (#8876) — recherche, filtres, « Réinitialiser »,
 * compteur. Elle ne DESSINE que ce que la passerelle sert : pas de `search` ⇒
 * pas de champ de recherche (un champ qui ne filtre rien est un contrôle sans
 * effet, loi 4) ; un filtre que la passerelle n'a pas n'est pas dans `filters`.
 *
 * « Réinitialiser » n'existe que si quelque chose est posé : un bouton qui ne
 * change rien n'a pas à être là. Tout passe à la ligne (`flex-wrap`) : à 375 px
 * la barre tient sur plusieurs lignes, jamais en défilement horizontal.
 */
export function AdminListToolbar({
  language,
  search,
  filters,
  secondary,
  onReset,
  trailing,
}: {
  readonly language: AdminLanguage;
  readonly search?: { readonly label: string; readonly value: string; readonly onChange: (q: string) => void };
  readonly filters?: readonly AdminToolbarFilter[];
  readonly secondary?: readonly AdminToolbarFilter[];
  readonly onReset?: () => void;
  readonly trailing?: ReactNode;
}) {
  const [sheet, setSheet] = useState(false);
  const isPosed = (filter: AdminToolbarFilter) => filter.value !== (filter.defaultValue ?? '');
  const posed = (secondary ?? []).filter(isPosed).length;
  const active = (search?.value.trim() ?? '') !== '' || (filters ?? []).some(isPosed) || posed > 0;

  return (
    <div data-admin-toolbar className="flex flex-wrap items-end gap-3">
      {search === undefined ? null : (
        /* `flexBasis` en style plutôt qu'en utilitaire : toute classe neuve entre dans la feuille de
           la première peinture, tenue au plafond (`budgets.json`). */
        <label className="grid min-w-0 flex-1 gap-1" style={{ flexBasis: '12rem' }}>
          <span className="text-caption" style={{ color: INK2 }}>
            {search.label}
          </span>
          <span className="relative flex items-center">
            <span aria-hidden="true" className="pointer-events-none absolute start-3" style={{ color: INK2 }}>
              <AdminGlyph name="magnifyingGlass" size={16} />
            </span>
            <input
              type="search"
              data-admin-search
              value={search.value}
              /* `onInput`, la convention des champs texte du dépôt (voir `sheet.tsx`) : un `onChange` n'y est jamais rappelé sous happy-dom. */
              onInput={(event) => search.onChange(event.currentTarget.value)}
              onChange={() => undefined}
              /* `size={1}` : la largeur propre d'un champ (vingt caractères) devenait la largeur
                 minimale de la barre, et la liste débordait à 195 px (#22164). `w-full` le remplit. */
              size={1}
              className={`w-full rounded-chip ps-10 pe-4 text-body ${FOCUS}`}
              style={FIELD}
            />
          </span>
        </label>
      )}
      {(filters ?? []).map((filter) => (
        <AdminFilterSelect key={filter.id} filter={filter} />
      ))}
      {secondary === undefined || secondary.length === 0 ? null : (
        <AdminButton popup="dialog" data={{ 'data-admin-filters-more': '' }} onClick={() => setSheet(true)}>
          <AdminGlyph name="funnel" size={16} />
          {posed === 0 ? translateAdmin(language, 'admin.list.filters') : translateAdmin(language, 'admin.list.filtersPosed', { count: String(posed) })}
        </AdminButton>
      )}
      {active && onReset !== undefined ? (
        <button
          type="button"
          data-admin-list-reset
          onClick={onReset}
          className={`inline-flex items-center gap-1 rounded-chip px-4 text-body font-medium ${FOCUS}`}
          style={{ minHeight: 44, color: BRAND, outlineColor: BRAND }}
        >
          <AdminGlyph name="x" size={14} />
          {translateAdmin(language, 'admin.list.reset')}
        </button>
      ) : null}
      {trailing === undefined ? null : (
        <span data-admin-toolbar-count className="ms-auto text-caption tabular-nums" style={{ color: INK2 }}>
          {trailing}
        </span>
      )}
      {sheet && secondary !== undefined ? (
        <Sheet title={translateAdmin(language, 'admin.list.filters')} presentation="centered" bodyAs="div" closeLabel={translateAdmin(language, 'admin.kit.close')} onClose={() => setSheet(false)}>
          <div data-admin-filters-sheet className="grid gap-4 px-5 pb-5 pt-2">
            {secondary.map((filter) => (
              <AdminFilterSelect key={filter.id} filter={filter} />
            ))}
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}

function AdminFilterSelect({ filter }: { readonly filter: AdminToolbarFilter }) {
  return (
    /* `min-w-0` + `w-full` : un `<select>` à largeur en pourcentage est COMPRESSIBLE, sa
       plus longue option n'impose plus sa largeur à la page (débordement à 430 px, #12670). */
    <label className="grid min-w-0 max-w-full gap-1">
      <span className="text-caption" style={{ color: INK2 }}>
        {filter.label}
      </span>
      <select
        data-admin-filter={filter.id}
        {...(filter.anchor === undefined ? {} : { [filter.anchor]: '' })}
        value={filter.value}
        onChange={(event) => filter.onChange(event.target.value)}
        className={`w-full rounded-chip px-3 text-body ${FOCUS}`}
        style={FIELD}
      >
        {filter.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export type AdminChipOption = { readonly value: string; readonly label: string; readonly count?: string };

/**
 * **DES FILTRES RAPIDES EN PUCES** (#8876) — un seul choix actif à la fois, posé
 * en un geste (les statuts d'un signalement, les types d'une publication). Le
 * choix actif porte `aria-pressed` ET un fond : la sélection ne repose jamais sur
 * la seule couleur. Chaque puce est une cible de 44 px.
 */
export function AdminFilterChips({
  label,
  options,
  value,
  onChange,
  anchor = 'data-admin-chip',
  disabled = false,
}: {
  readonly label: string;
  readonly options: readonly AdminChipOption[];
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Le nom de l'attribut qui porte la valeur de chaque puce — l'ancre que l'écran a déjà publiée à ses témoins. */
  readonly anchor?: `data-${string}`;
  /** Des puces dont les valeurs ne sont pas encore servies : visibles, mais inertes. */
  readonly disabled?: boolean;
}) {
  return (
    <div role="group" aria-label={label} data-admin-chips className="flex flex-wrap gap-2">
      {options.map((option) => {
        const pressed = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={pressed}
            {...{ [anchor]: option.value }}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={`btn-press inline-flex items-center gap-2 rounded-chip px-4 text-body font-medium disabled:opacity-40 ${FOCUS}`}
            style={{
              minHeight: 44,
              outlineColor: BRAND,
              color: pressed ? BRAND : INK,
              border: `1px solid ${pressed ? BRAND : EDGE}`,
              backgroundColor: pressed ? 'color-mix(in srgb, var(--color-ios-brand) 12%, transparent)' : SURFACE,
            }}
          >
            {pressed ? <AdminGlyph name="check" size={14} /> : null}
            {option.label}
            {option.count === undefined ? null : (
              <span className="text-caption tabular-nums" style={{ color: INK2 }}>
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
