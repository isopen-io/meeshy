/**
 * CE QUE LA PASTILLE DU BOUTON AMIS PORTE (#21586) — un chiffre pour ce qui attend une réponse dans la vue Amis,
 * une flamme sans chiffre pour le jeu entre amis.
 *
 * Le client ne recalcule aucune règle : le compte des demandes vient du panier des demandes reçues (une montée de
 * cercle proposée est une demande, elle y est déjà), le duo vient du bloc `game` servi par la passerelle.
 * « Jeu masqué » retire le duo, jamais les demandes. Aucun bloc (cache vide, ancien serveur) : les demandes seules.
 */
export type FriendsAttention = {
  readonly requests: number;
  readonly duoInvitation: boolean;
  readonly play: boolean;
};

export const NO_FRIENDS_ATTENTION: FriendsAttention = { requests: 0, duoInvitation: false, play: false };

/** La part du bloc `game.duo` que la loi lit — rien d'autre. */
export type FriendsAttentionDuo = {
  readonly status: 'none' | 'invited' | 'active' | 'completed' | 'abandoned' | 'expired';
  readonly role: 'inviter' | 'invitee' | null;
  readonly progress: { readonly mineDone: boolean } | null;
};

export type FriendsAttentionSource = {
  readonly pendingRequests: number;
  readonly duo: FriendsAttentionDuo | null | undefined;
};

const wholeCount = (count: number): number => (Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0);

const awaitsMyAnswer = (duo: FriendsAttentionDuo): boolean => duo.status === 'invited' && duo.role === 'invitee';

const awaitsMyPart = (duo: FriendsAttentionDuo): boolean => duo.status === 'active' && duo.progress?.mineDone === false;

export function friendsAttention(source: FriendsAttentionSource, options: { readonly gameHidden: boolean }): FriendsAttention {
  const requests = wholeCount(source.pendingRequests);
  const duo = options.gameHidden ? null : source.duo;
  if (duo === null || duo === undefined) return { ...NO_FRIENDS_ATTENTION, requests };
  return { requests, duoInvitation: awaitsMyAnswer(duo), play: awaitsMyPart(duo) };
}

/** Le chiffre de la pastille : ce qui attend une réponse. La flamme ne s'y ajoute jamais. */
export const friendsAttentionCount = (attention: FriendsAttention): number => attention.requests + (attention.duoInvitation ? 1 : 0);
