import { servedSignalApplies } from '@meeshy/shared/utils/end-to-end-row';

import { endToEndRegimeLedger, endToEndSealed, type EndToEndRegimeState } from '@/lib/end-to-end-regime-ledger';

import type { Message } from './types';

/**
 * **CE QUE LA PASSERELLE ANNONCE EN CLAIR SUR UNE LIGNE CHIFFRÉE DE BOUT EN BOUT
 * N'EST JAMAIS TENU POUR VRAI** (#24341) — la porte unique des puits
 * `reaction:added|removed`, `message:pinned|unpinned` et de l'amorce de « ma
 * réaction ». La loi est `servedSignalApplies` (`@meeshy/shared`, jumelle
 * d'Android `ServedSignalAdmission`) ; le régime de la conversation est celui
 * que le registre du compte a appris ou retient.
 */
export type SignalRegime = Pick<EndToEndRegimeState, 'sealed'> & Partial<Pick<EndToEndRegimeState, 'held'>>;

export const currentSignalRegime = (): SignalRegime => endToEndRegimeLedger.getState();

export const servedSignalAppliesTo = (
  regime: SignalRegime,
  conversationId: string,
  row: Pick<Message, 'isEncrypted' | 'encryptionMode' | 'content'> | undefined,
): boolean => servedSignalApplies({ conversationSealed: endToEndSealed(regime, { conversationId }), row: row ?? null });

/** Les épinglés servis qui se montrent : aucune ligne scellée, aucune ligne d'une conversation chiffrée de bout en bout. */
export function servedPinsShown<T extends Pick<Message, 'isEncrypted' | 'encryptionMode' | 'content'>>(
  regime: SignalRegime,
  conversationId: string,
  messages: readonly T[],
): readonly T[] {
  const shown = messages.filter((message) => servedSignalAppliesTo(regime, conversationId, message));
  return shown.length === messages.length ? messages : shown;
}
