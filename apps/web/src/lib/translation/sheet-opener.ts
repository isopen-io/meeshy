import { createStore, type StoreApi } from 'zustand/vanilla';

/**
 * QUEL CONTENU OUVRE LA FEUILLE DE TRADUCTION (#26314) — la marque sous un
 * contenu, le menu et la pilule d'échec passent par ici : une seule feuille,
 * ouverte par l'écran qui montre ce contenu.
 */
export type TranslationSheetTarget = { readonly contentId: string };

export const createTranslationSheetOpener = (): StoreApi<{ readonly target: TranslationSheetTarget | null }> =>
  createStore<{ readonly target: TranslationSheetTarget | null }>(() => ({ target: null }));

export const translationSheetOpener = createTranslationSheetOpener();

export const openTranslationSheet = (contentId: string, opener = translationSheetOpener): void => opener.setState({ target: { contentId } });

export const closeTranslationSheet = (opener = translationSheetOpener): void => opener.setState({ target: null });
