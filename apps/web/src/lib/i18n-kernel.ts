/**
 * Les phrases de My Kernel (#21489), dans les sept langues : celles des apps, chargées avec l'écran et une langue à la
 * fois, jamais dans les catalogues que chaque lecteur télécharge. Une clé absente d'une langue ne compile pas.
 */
import type fr from './interface-catalogs/catalog-kernel-fr';
import type { InterfaceLanguage } from './interface-language';

export type KernelKey = keyof typeof fr;
type BaseOf<K> = K extends `${infer Base}.other` ? Base : never;
export type KernelCountKey = BaseOf<KernelKey>;

export type KernelCatalog = Readonly<Record<KernelKey, string>> & Readonly<Partial<Record<`${KernelCountKey}.${'zero' | 'one' | 'two' | 'few' | 'many'}`, string>>>;

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<{ readonly default: KernelCatalog }>>> = {
  fr: () => import('./interface-catalogs/catalog-kernel-fr'),
  en: () => import('./interface-catalogs/catalog-kernel-en'),
  es: () => import('./interface-catalogs/catalog-kernel-es'),
  pt: () => import('./interface-catalogs/catalog-kernel-pt'),
  de: () => import('./interface-catalogs/catalog-kernel-de'),
  it: () => import('./interface-catalogs/catalog-kernel-it'),
  ar: () => import('./interface-catalogs/catalog-kernel-ar'),
};

const loaded = new Map<InterfaceLanguage, KernelCatalog>();

export async function loadKernelCatalog(language: InterfaceLanguage): Promise<KernelCatalog> {
  const catalog = loaded.get(language) ?? (await LOADERS[language]()).default;
  loaded.set(language, catalog);
  return catalog;
}

/** Cette langue si ses phrases sont là, sinon une langue déjà chargée. */
export const kernelLanguageAtHand = (language: InterfaceLanguage): InterfaceLanguage => (loaded.has(language) ? language : ([...loaded.keys()].at(-1) ?? language));

const fill = (text: string, values: readonly string[]): string => text.replace(/\{(\d+)\}/g, (whole, index: string) => values[Number(index)] ?? whole);

export type KernelText = {
  readonly language: InterfaceLanguage;
  readonly say: (key: KernelKey, ...values: readonly (string | number)[]) => string;
  /** `{0}` est le compte, accordé ; `rest` remplit `{1}` et la suite. */
  readonly count: (key: KernelCountKey, n: number, ...rest: readonly (string | number)[]) => string;
};

export function kernelTextOf(language: InterfaceLanguage): KernelText {
  const catalog = loaded.get(language);
  if (catalog === undefined) throw new Error(`Catalogue du Kernel « ${language} » lu avant d'être chargé.`);
  const number = (value: string | number): string => (typeof value === 'number' ? value.toLocaleString(language) : value);
  const plural = new Intl.PluralRules(language);
  return {
    language,
    say: (key, ...values) => fill(catalog[key], values.map(number)),
    count: (key, n, ...rest) => fill(catalog[`${key}.${plural.select(n)}` as const] ?? catalog[`${key}.other`], [n, ...rest].map(number)),
  };
}
