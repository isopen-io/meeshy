/**
 * LES BORNES ET LES CODES DU SONDAGE (#12638), sans validateur : un client qui
 * compose ou lit un sondage les importe sans embarquer `zod` dans son chunk
 * (#12639). `./poll.ts` les réexporte pour la passerelle.
 */
export const POLL_LIMITS = {
  minOptions: 2,
  maxOptions: 10,
  questionMaxLength: 300,
  optionMaxLength: 100,
} as const;

export const POLL_ERROR_CODES = {
  E2EE_UNSUPPORTED: 'POLL_E2EE_UNSUPPORTED',
  NOT_FOUND: 'POLL_NOT_FOUND',
  CLOSED: 'POLL_CLOSED',
  INVALID_CHOICE: 'POLL_INVALID_CHOICE',
  NOT_CREATOR: 'POLL_NOT_CREATOR',
  CLOSES_AT_PAST: 'POLL_CLOSES_AT_PAST',
} as const;

export type PollErrorCode = (typeof POLL_ERROR_CODES)[keyof typeof POLL_ERROR_CODES];
