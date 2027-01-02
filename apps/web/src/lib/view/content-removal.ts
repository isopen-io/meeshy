import { useEffect, useState } from 'react';

import type { AdminSettableVisibility } from '@meeshy/shared/types/admin-publication-states';
import { isPrivilegedPlatformRole } from '@meeshy/shared/utils/platform-privilege';

import { currentInterfaceLanguage } from '@/lib/interface-language';

/**
 * **RETIRER LE CONTENU D'UN AUTRE** (#11150) — la loi du client, reflet du
 * contrat de la passerelle (issue sœur du milestone « Un administrateur retire
 * le contenu d'un autre et l'auteur sait pourquoi »).
 *
 * - Un MESSAGE d'un autre se retire dans un groupe, une conversation publique,
 *   globale ou de diffusion — jamais en direct — par son créateur, un
 *   administrateur ou un modérateur de la conversation, ou par un rôle de
 *   plateforme MODERATOR, ADMIN ou BIGBOSS.
 * - Une PUBLICATION (post, réel, story) ou un COMMENTAIRE d'un autre se retire
 *   par un rôle de plateforme MODERATOR, ADMIN ou BIGBOSS.
 * - Le MOTIF est obligatoire : nettoyé, 3 à 500 caractères. L'auteur en est
 *   prévenu (notification `content_removed`).
 *
 * Ceci ne décide que de ce qu'on MONTRE ; la passerelle reste l'autorité
 * (hiérarchie entre rôles comprise) et un refus se défait côté client.
 */
export const MODERATION_REASON_MIN = 3;
export const MODERATION_REASON_MAX = 500;

export function moderationReasonOf(text: string): string | null {
  const reason = text.trim();
  return reason.length >= MODERATION_REASON_MIN && reason.length <= MODERATION_REASON_MAX ? reason : null;
}

export function removalBody(reason: string | undefined): { readonly body?: { readonly reason: string } } {
  return reason === undefined ? {} : { body: { reason } };
}

/**
 * Rôle de plateforme MODERATOR, ADMIN ou BIGBOSS, comparé EXACTEMENT — la table que `platformModerates`
 * (`message-action-policy`) lit elle-même, prise à sa source pour que la visionneuse de stories n'emporte pas la loi
 * d'actions des messages avant son premier média (#25632). Le retrait d'un MESSAGE se lit sur `verdicts.remove`
 * (`messageActionsOf`).
 */
export const moderatesPlatformContent = (platformRole: string | null | undefined): boolean => isPrivilegedPlatformRole(platformRole);

/**
 * **« VISIBILITÉ… », CÔTÉ HÔTE** (#26974) — ce que le lecteur de stories et le menu « ⋯ » partagent. La loi des
 * niveaux, ses mots, le port et la feuille viennent à la demande : un lecteur sans rôle de modération n'en télécharge rien.
 * Dans CE module, et pas un autre : le chemin critique de `/story` compte ses modules (#25632).
 */
export type AudiencesFor = (visibility: string | null | undefined) => readonly AdminSettableVisibility[];

export type VisibilityChange = { readonly postId: string; readonly visibility: AdminSettableVisibility; readonly reason: string | null };

export type ChangeVisibility = (change: VisibilityChange) => Promise<boolean>;

export type VisibilityModeration = {
  readonly audiencesFor: AudiencesFor;
  /** « Visibilité… », dans la langue de l'interface. */
  readonly actionLabel: string;
  /** L'annonce du résultat : elle ne dit l'auteur prévenu que s'il l'est. */
  readonly noticeOf: (outcome: { readonly changed: boolean; readonly rule: ReasonRule; readonly reason: string | null }) => string;
};

/** `null` tant que tout n'est pas là, ou pour qui ne modère pas : l'entrée n'existe alors pas. */
export function useVisibilityModeration(moderates: boolean): VisibilityModeration | null {
  const language = currentInterfaceLanguage();
  const [moderation, setModeration] = useState<VisibilityModeration | null>(null);
  useEffect(() => {
    if (!moderates) return;
    let mounted = true;
    void import('./moderation-audiences')
      .then(({ loadVisibilityModeration }) => loadVisibilityModeration(language))
      .then(
        (loaded) => {
          if (mounted) setModeration(loaded);
        },
        () => undefined,
      );
    return () => {
      mounted = false;
    };
  }, [moderates, language]);
  return moderates ? moderation : null;
}

/**
 * **LE MOTIF D'UN CHANGEMENT DE VISIBILITÉ, SELON LE RANG** (#26974) — MODERATOR l'écrit ; ADMIN peut s'en passer, et
 * l'auteur est prévenu de toute façon ; BIGBOSS peut s'en passer, et l'auteur n'est prévenu que s'il l'écrit.
 */
export type ReasonRule = 'required' | 'optional-told' | 'optional-silent';

const REASON_RULE_BY_RANK: ReadonlyMap<string, ReasonRule> = new Map([
  ['MODERATOR', 'required'],
  ['ADMIN', 'optional-told'],
  ['BIGBOSS', 'optional-silent'],
]);

export const reasonRuleOf = (platformRole: string | null | undefined): ReasonRule => REASON_RULE_BY_RANK.get(platformRole ?? '') ?? 'required';

export const sendVisibilityChange: ChangeVisibility = (change) =>
  import('@/lib/api/post-visibility').then(({ changePostVisibilityAction }) => changePostVisibilityAction(change)).catch(() => false);
