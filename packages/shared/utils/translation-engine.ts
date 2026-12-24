import type { TranslationEngine } from './translation-display.js';

/**
 * LA LOI DU MOTEUR (#26311) — qui traduit, et ce qu'on a le droit d'envoyer.
 *
 * Déjà disponible, puis l'appareil, puis Meeshy. Trois interdits passent avant
 * l'ordre : un contenu supprimé ne se traduit pas ; un contenu protégé
 * (éphémère, vue unique, flouté) ou chiffré de bout en bout ne part JAMAIS au
 * serveur ; un mode de chiffrement inconnu se lit comme le bout en bout.
 *
 * Un modèle à télécharger demande l'accord de la personne : un geste le demande,
 * l'automatique ne le demande jamais.
 */
export type DeviceTranslationCapability = 'ready' | 'download' | 'declined' | 'unsupported';

export type TranslationEngineInput = {
  readonly available: boolean;
  readonly automatic: boolean;
  readonly encryptionMode?: string | null;
  readonly isProtected: boolean;
  readonly isDeleted: boolean;
  readonly device: DeviceTranslationCapability;
  readonly isOnline: boolean;
};

export type TranslationEngineRefusal = 'deleted' | 'protected' | 'encrypted' | 'offline';

export type TranslationEngineDecision =
  | { readonly use: 'available' }
  | { readonly use: 'device'; readonly asksDownload: boolean; readonly keepsResult: boolean }
  | { readonly use: 'meeshy' }
  | { readonly use: 'none'; readonly reason: TranslationEngineRefusal };

const SERVER_READABLE_MODES: ReadonlySet<string> = new Set(['', 'none', 'server', 'hybrid']);

export const serverMayReadContent = (encryptionMode: string | null | undefined): boolean =>
  SERVER_READABLE_MODES.has((encryptionMode ?? '').trim().toLowerCase());

export function resolveTranslationEngine(input: TranslationEngineInput): TranslationEngineDecision {
  if (input.isDeleted) return { use: 'none', reason: 'deleted' };
  if (input.available) return { use: 'available' };

  const serverReads = serverMayReadContent(input.encryptionMode);
  const mayLeaveDevice = serverReads && !input.isProtected;
  const downloads = input.device === 'download' && !input.automatic && input.isOnline;
  if (input.device === 'ready' || downloads) {
    return { use: 'device', asksDownload: input.device === 'download', keepsResult: mayLeaveDevice };
  }
  if (!mayLeaveDevice) return { use: 'none', reason: serverReads ? 'protected' : 'encrypted' };
  return input.isOnline ? { use: 'meeshy' } : { use: 'none', reason: 'offline' };
}

export type TranslationPrivacyNote = 'on-device' | 'meeshy-server';

/** La ligne de confidentialité de la feuille : une seule, celle du moteur qui servira. */
export const translationPrivacyNote = (engine: TranslationEngine | null): TranslationPrivacyNote | null =>
  engine === null ? null : engine === 'device' ? 'on-device' : 'meeshy-server';
