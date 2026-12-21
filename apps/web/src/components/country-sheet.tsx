import { useState } from 'react';

import { Glyph } from '@/components/glyph';
import { COUNTRIES, countryName, type Country } from '@/lib/countries';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

import { Sheet, SheetEmpty } from './sheet';

/**
 * LA FEUILLE DE CHOIX DU PAYS (#5555, E8) — miroir de `SignupCountrySheet`
 * (`SignupView.swift:487-536`) : liste recherchable (nom, indicatif, ISO),
 * rangées 44 px, sélection = fermeture.
 *
 * Le comportement MODAL (piège de focus, Échap, inertie du fond) vit dans
 * `Sheet` — voir son doc-comment : il n'est pas recopié ici, et sa jumelle
 * `LanguageSheet` le partage.
 */
export function CountrySheet({
  selected,
  onSelect,
  onClose,
}: {
  readonly selected?: string;
  readonly onSelect: (country: Country) => void;
  readonly onClose: () => void;
}) {
  const [search, setSearch] = useState('');
  const language = currentInterfaceLanguage();
  const locale = typeof document === 'object' ? document.documentElement.lang || 'fr' : 'fr';

  const needle = search.trim().toLowerCase();
  const filtered =
    needle === ''
      ? COUNTRIES
      : COUNTRIES.filter(
          (country) =>
            countryName(country, locale).toLowerCase().includes(needle) ||
            country.dialCode.includes(needle) ||
            country.id.toLowerCase().includes(needle),
        );

  return (
    <Sheet
      title={translate(language, 'signup.country.title')}
      searchLabel={translate(language, 'signup.country.search')}
      searchPlaceholder={translate(language, 'signup.country.search')}
      search={search}
      onSearchChange={setSearch}
      onClose={onClose}
    >
      {filtered.map((country) => (
        <li key={country.id}>
          <button
            type="button"
            onClick={() => onSelect(country)}
            aria-current={country.id === selected ? 'true' : undefined}
            className="btn-press flex w-full items-center gap-3 px-4 text-start"
            style={{ minHeight: 44 }}
          >
            <span aria-hidden="true">{country.flag}</span>
            <span className="flex-1 text-body" style={{ color: 'var(--color-ios-ink)' }}>
              {countryName(country, locale)}
            </span>
            <span className="text-title" style={{ color: 'var(--color-ios-ink-2)' }}>
              {country.dialCode}
            </span>
            {country.id === selected ? <Glyph name="check" size={14} style={{ color: 'var(--color-ios-brand)' }} /> : null}
          </button>
        </li>
      ))}
      {filtered.length === 0 ? <SheetEmpty label={translate(language, 'signup.country.none', { query: search })} /> : null}
    </Sheet>
  );
}
