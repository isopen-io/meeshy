/**
 * COQUILLE DE RÉ-EXPORT — la loi vit dans `@meeshy/shared/utils/message-liveness`.
 *
 * Elle a déménagé avec #26374 parce que `services/agent` garde des messages en
 * mémoire et doit savoir lesquels ne se lisent plus, sans rien pouvoir importer
 * de la passerelle (même geste que `utils/prisma-unset.ts`, #20111). Ne rien y
 * réimplémenter : une seconde définition serait la jumelle divergente que cette
 * loi existe pour empêcher.
 */
export {
  MESSAGE_LIVENESS_SELECT,
  messageLivenessOf,
  messageLivenessRowOf,
  type MessageDeathCause,
  type MessageLiveness,
  type MessageLivenessRow,
  type MessageLivenessVerdict,
} from '@meeshy/shared/utils/message-liveness';
