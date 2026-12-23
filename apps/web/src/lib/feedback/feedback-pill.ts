/**
 * LA PASTILLE DES RETOURS (#26117) — verte quand c'est fait, orange quand la personne peut corriger ou attendre,
 * rouge quand rien n'est parti. Elle descend du haut de l'écran, rebondit, puis repart ; `open` y pose un « > ».
 *
 * Ce module ne porte que l'appel : la vue arrive au premier retour, jamais avec la première peinture.
 */
export type PillTone = 'success' | 'notice' | 'failure';

export type FeedbackPill = {
  readonly tone: PillTone;
  readonly text: string;
  readonly open?: { readonly label: string; readonly run: () => void };
};

export type NotifyPill = (pill: FeedbackPill) => void;

export const showFeedbackPill: NotifyPill = (pill) => {
  void import('@/components/feedback-pill-host').then(({ presentFeedbackPill }) => presentFeedbackPill(pill), () => undefined);
};
