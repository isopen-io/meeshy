import type { DeviceTranslationCapability } from '@meeshy/shared/utils/message-action-policy';

import { e2eeVaultMayExist, type VaultPresenceHost } from './third-party-runtime-gate';

/**
 * **L'APPAREIL PEUT-IL TRADUIRE ?** (#24612) — la capacité que la loi des gestes
 * lit pour offrir « Traduire » dans une conversation chiffrée de bout en bout,
 * où le serveur ne voit jamais le clair. Elle dit ce que `offerToDevice`
 * (`runtime.ts`) lancera VRAIMENT : un Worker, sous la porte de l'origine, qui
 * refuse tout navigateur où un coffre chiffré peut exister
 * (`e2eeVaultMayExist`, #18999). La Translator API du navigateur
 * (`Translator`) n'y suffit pas : elle n'est qu'un accélérateur de la file que
 * la même porte lance, et ne traduit rien quand la porte refuse — l'offrir
 * serait un geste sans effet. Lancer cette API hors de la porte (elle ne
 * charge aucun code tiers) est un lot à part.
 * Le consentement n'en fait pas partie : c'est un accord, pas une capacité, et
 * le geste « Traduire sur l'appareil » mène aux réglages quand il manque.
 * Fermé par défaut : toute sonde qui échoue rend `unavailable`.
 */
export type DeviceTranslationHost = VaultPresenceHost & {
  readonly Worker?: unknown;
  readonly WebAssembly?: unknown;
};

export async function deviceTranslationCapability(host: DeviceTranslationHost): Promise<DeviceTranslationCapability> {
  try {
    if (host.Worker === undefined || host.WebAssembly === undefined) return 'unavailable';
    return (await e2eeVaultMayExist(host)) ? 'unavailable' : 'available';
  } catch {
    return 'unavailable';
  }
}
