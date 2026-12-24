/**
 * My Kernel — l'événement d'état du coffre, émis sur `user:<moi>` seulement.
 * Il ne porte AUCUN secret : un appareil qui le reçoit efface ses clés en
 * mémoire et son cache de vignettes, puis relit `GET /me/kernel`.
 */
export type KernelStateReason = 'locked' | 'destroyed' | 'code-changed' | 'category-code-changed' | 'created' | 'deposit-setting-changed';

export interface KernelStateEventData {
  readonly reason: KernelStateReason;
  /** L'époque du coffre APRÈS l'événement : un cache d'une autre époque est périmé. */
  readonly epoch: number;
  readonly at: string;
  /**
   * Le jeton opaque joint par l'appareil qui a agi (#22450) : lui seul y
   * reconnaît son écho. Absent (ancien client, action serveur) ⇒ tout appareil verrouille.
   */
  readonly origin?: string;
}
