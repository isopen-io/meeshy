import type { InviteOutcome } from '@/lib/api/community-invite';
import { translateMembership as t } from '@/lib/i18n-community-membership-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **CE QU'UNE INVITATION A DONNÉ, DIT DANS LA LANGUE DU LECTEUR** (#6376) — une
 * seule phrase pour la feuille « Inviter » et pour la création : combien sont
 * entrés, et si quelqu'un n'a pas pu l'être. Elle ne dit jamais POURQUOI une
 * personne a été refusée (compte inconnu, désactivé, bloqué : la passerelle
 * rend le même 404). Un budget d'ajouts plein (#20657) se dit à part, et
 * l'emporte sur une panne voisine : réessayer aussitôt n'y servirait à rien.
 * La phrase ne dit pas QUI est saturé — l'acteur ou la personne ajoutée — pas
 * plus que la passerelle, qui rend le même code pour les deux.
 */
export function inviteStatusOf(language: InterfaceLanguage, outcome: InviteOutcome): string {
  if (outcome.status === 'offline') return t(language, 'community.invite.offline');
  if (outcome.invited === 0) {
    if (outcome.throttled > 0) return t(language, 'community.invite.throttled');
    if (outcome.failed > 0) return t(language, 'community.invite.failed');
    return t(language, outcome.already > 0 && outcome.refused === 0 ? 'community.invite.member' : 'community.invite.refused');
  }
  const added = outcome.invited === 1 ? t(language, 'community.invite.done.one') : t(language, 'community.invite.done.other', { count: String(outcome.invited) });
  if (outcome.throttled > 0) return `${added} ${t(language, 'community.invite.throttled')}`;
  return outcome.refused + outcome.failed > 0 ? `${added} ${t(language, 'community.invite.partial')}` : added;
}

const handed = new Map<string, string>();
const listeners = new Map<string, Set<(status: string) => void>>();

/**
 * La création et l'écran « Inviter » (#18318 N5) NAVIGUENT vers le détail : la
 * phrase de l'invitation y est remise UNE fois, puis oubliée — un retour au
 * détail plus tard ne la redit pas. Si le détail est déjà monté quand la
 * passerelle répond (l'écran « Inviter » revient AVANT la réponse), elle lui
 * est dite aussitôt (`subscribeInviteStatus`) ; sinon elle attend la prochaine écoute.
 */
export function handInviteStatus(communityId: string, status: string): void {
  const live = listeners.get(communityId);
  if (live !== undefined && live.size > 0) {
    live.forEach((listener) => listener(status));
    return;
  }
  handed.set(communityId, status);
}

export function takeInviteStatus(communityId: string): string | null {
  const status = handed.get(communityId) ?? null;
  handed.delete(communityId);
  return status;
}

/**
 * L'écoute commence par la phrase déjà remise : le détail s'abonne dans un
 * effet, APRÈS son rendu, et une réponse arrivée entre les deux ne doit pas
 * attendre un montage suivant (mesuré en CI, #18318 N5).
 */
export function subscribeInviteStatus(communityId: string, listener: (status: string) => void): () => void {
  const pending = takeInviteStatus(communityId);
  if (pending !== null) listener(pending);
  const live = listeners.get(communityId) ?? new Set();
  live.add(listener);
  listeners.set(communityId, live);
  return () => {
    live.delete(listener);
    if (live.size === 0) listeners.delete(communityId);
  };
}
