/**
 * LE NUMÉRO DE BUILD DES COQUES, tel que le pilote le POSE (#6263).
 *
 * `scripts/build-shells.mjs` le résout UNE fois et le passe à tout ce qu'il
 * lance : `vite build` (la signature), gradle et xcodebuild (l'artefact). Ce
 * module est la seule lecture de cette variable, partagée par le pilote,
 * `vite.config.ts` et le prérendu des pages institutionnelles : ce que la
 * signature montre est donc ce que l'artefact porte.
 *
 * JavaScript nu, sans dépendance : le pilote tourne sous `node`.
 */

/** Le plafond qu'Android impose à `versionCode`. */
export const ANDROID_VERSION_CODE_MAX = 2_100_000_000;

/** Rend le numéro posé, `null` s'il ne l'est pas, et REFUSE une valeur qui n'est pas un compteur. */
export function declaredShellBuildNumber(env) {
  const declared = env.MEESHY_SHELL_BUILD_NUMBER;
  if (declared === undefined) return null;
  if (!/^[1-9]\d*$/.test(declared)) {
    throw new Error(
      `MEESHY_SHELL_BUILD_NUMBER="${declared}" n'est pas un entier positif — un numéro de build est un ` +
        'compteur, jamais zéro, jamais négatif, jamais décimal.',
    );
  }
  const value = Number(declared);
  if (value > ANDROID_VERSION_CODE_MAX) {
    throw new Error(
      `MEESHY_SHELL_BUILD_NUMBER="${declared}" dépasse le plafond ${ANDROID_VERSION_CODE_MAX} qu'Android ` +
        'impose à versionCode.',
    );
  }
  return value;
}

/** Ce que la signature montre : le numéro en coque, `null` sur le web, où aucun artefact ne le porte. */
export function shownShellBuildNumber(env) {
  return env.MEESHY_TARGET === 'capacitor' ? declaredShellBuildNumber(env) : null;
}
