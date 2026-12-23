/**
 * LES LIBELLÉS DE `/kernel/destroy` (#21480), dans les sept langues du
 * produit. Importés statiquement par la seule page qui les rend
 * (`routes/kernel-destroy.tsx`) : ils voyagent dans son chunk, jamais dans
 * les catalogues d'interface que chaque lecteur télécharge (budget
 * `interface_catalogs`, `scripts/measure-weight.mjs`).
 *
 * L'adresse est atteinte UNE fois, depuis un courriel d'alerte, par qui veut
 * effacer son coffre : dix-sept clés × sept langues n'ont rien à faire dans un
 * catalogue que toute l'application charge (#21532).
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation
 * (`satisfies KernelDestroyCatalog`).
 */
import ar from './interface-catalogs/catalog-kernel-destroy-ar';
import de from './interface-catalogs/catalog-kernel-destroy-de';
import en from './interface-catalogs/catalog-kernel-destroy-en';
import es from './interface-catalogs/catalog-kernel-destroy-es';
import fr from './interface-catalogs/catalog-kernel-destroy-fr';
import it from './interface-catalogs/catalog-kernel-destroy-it';
import pt from './interface-catalogs/catalog-kernel-destroy-pt';
import type { InterfaceLanguage } from './interface-language';

export type KernelDestroyKey = keyof typeof fr;

export type KernelDestroyCatalog = Readonly<Record<KernelDestroyKey, string>>;

const CATALOGS: Readonly<Record<InterfaceLanguage, KernelDestroyCatalog>> = { fr, en, es, pt, de, it, ar };

export const KERNEL_DESTROY_KEYS = Object.keys(fr) as readonly KernelDestroyKey[];

export function translateKernelDestroy(language: InterfaceLanguage, key: KernelDestroyKey): string {
  return CATALOGS[language][key];
}
