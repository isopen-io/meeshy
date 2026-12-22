/**
 * LE PLAFOND D'UNE ENTRÉE DE `budgets.json` POUR UNE CIBLE DE CONSTRUCTION (#25751).
 *
 * `measure-weight.mjs` mesure le web (`dist/`) et la coque Capacitor (`MEESHY_TARGET=capacitor`, construite par
 * `check-shell-dist.mjs`). La coque charge ce que le web ne charge pas — le pont natif d'un appel — et un écart
 * STRUCTURE se déclare à côté du plafond web, sous `capacitor: { value, source }`, jamais à sa place. Sans
 * déclaration, la coque tient le plafond web.
 */

/** @param {Readonly<Record<string, string | undefined>>} env */
export const buildTarget = (env) => (env.MEESHY_TARGET === 'capacitor' ? 'capacitor' : 'web');

/**
 * @param {{ value?: unknown, capacitor?: { value?: unknown } } | undefined} entry
 * @param {'web' | 'capacitor'} target
 * @returns {number | undefined}
 */
export function budgetCap(entry, target) {
  const web = typeof entry?.value === 'number' ? entry.value : undefined;
  return web !== undefined && shellCapApplies(entry, target) ? entry.capacitor.value : web;
}

/** La clé de `budgets.json` qui a jugé : un dépassement la cite, celle de la coque quand c'est elle. */
export const budgetCapPath = (path, entry, target) => (shellCapApplies(entry, target) ? `${path}.capacitor` : path);

const shellCapApplies = (entry, target) => target === 'capacitor' && typeof entry?.value === 'number' && typeof entry?.capacitor?.value === 'number';
