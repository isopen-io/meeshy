import { useEffect } from 'react';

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
 * La création NAVIGUE vers le détail une fois la communauté créée, et l'écran
 * « Inviter » revient à l'écran d'origine dès l'envoi (#18318 N5) : la phrase
 * de l'invitation est remise à l'écran de la communauté qui l'écoute, ou
 * gardée pour celui qui montera ensuite. Elle se dit une fois, puis s'oublie —
 * un retour au détail plus tard ne la redit pas.
 */
export function handInviteStatus(communityId: string, status: string): void {
  const heard = listeners.get(communityId);
  if (heard !== undefined && heard.size > 0) {
    heard.forEach((listener) => listener(status));
    return;
  }
  handed.set(communityId, status);
}

export function takeInviteStatus(communityId: string): string | null {
  const status = handed.get(communityId) ?? null;
  handed.delete(communityId);
  return status;
}

/** L'écran d'une communauté dit le bilan remis avant sa montée, puis chaque bilan remis pendant qu'il est là. */
export function useHandedInviteStatus(communityId: string, announce: (status: string) => void): void {
  useEffect(() => {
    const pending = takeInviteStatus(communityId);
    if (pending !== null) announce(pending);
    const heard = listeners.get(communityId) ?? new Set<(status: string) => void>();
    heard.add(announce);
    listeners.set(communityId, heard);
    return () => {
      heard.delete(announce);
      if (heard.size === 0) listeners.delete(communityId);
    };
  }, [communityId, announce]);
}
