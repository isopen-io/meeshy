import type { SuggestedReplyCandidate, SuggestedReplyContext } from '@meeshy/shared/types/suggested-replies';

/**
 * LE PORT D'UN MOTEUR DE RÉPONSES SUGGÉRÉES (#22910) — un modèle qui tourne SUR
 * l'appareil, ou rien. Aucun moteur ne parle à un serveur : sans modèle local, la loi
 * partagée complète par le plancher (`acceptSuggestedReplies`).
 *
 * `generate` ne rejette jamais : une panne, un refus ou une annulation rendent `[]`.
 */
export type SuggestedReplyEngine = {
  readonly id: string;
  readonly generate: (
    context: SuggestedReplyContext,
    replyLanguage: string,
    signal: AbortSignal,
  ) => Promise<readonly SuggestedReplyCandidate[]>;
};

export const unavailableSuggestedReplyEngine: SuggestedReplyEngine = {
  id: 'unavailable',
  generate: async () => [],
};
