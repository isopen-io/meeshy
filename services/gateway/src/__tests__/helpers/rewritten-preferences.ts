/**
 * Ce qu'une colonne de réglages vaut après un remplacement ou une réinitialisation,
 * écrits comme les routes les écrivent, sur la table en mémoire.
 */
import {
  keptKeysOf,
  type PreferenceCategory,
  type PreferenceDocument,
} from '../../routes/me/preferences/preference-registry';
import { replaceCategoriesAtomically, resetCategoriesAtomically } from '../../routes/me/preferences/preference-atomic-merge';
import { makeUserPreferencesStore } from './user-preferences-store';

const USER = '507f1f77bcf86cd799439011';

type Rewrite = {
  readonly category: PreferenceCategory;
  /** Ce que la colonne porte avant le geste ; `null` quand le compte n'a encore aucune ligne. */
  readonly stored: PreferenceDocument | null;
};

const storeWith = ({ category, stored }: Rewrite) =>
  makeUserPreferencesStore({ rows: stored === null ? {} : { [USER]: { [category]: stored } } });

export async function columnAfterReplacement({
  named,
  document,
  ...before
}: Rewrite & { readonly named: PreferenceDocument; readonly document: PreferenceDocument }): Promise<unknown> {
  const { category } = before;
  const row = await replaceCategoriesAtomically(
    storeWith(before) as never,
    USER,
    [{ category, document, kept: keptKeysOf(category, named) }],
    { id: true, [category]: true }
  );
  return row[category];
}

export async function columnAfterReset(before: Rewrite): Promise<unknown> {
  const store = storeWith(before);
  await resetCategoriesAtomically(store as never, USER, [{ category: before.category, kept: keptKeysOf(before.category) }]);
  return store.rowOf(USER)?.[before.category];
}
