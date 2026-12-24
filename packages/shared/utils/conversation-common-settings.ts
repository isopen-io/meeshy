/**
 * QUI RÈGLE CE QUI EST COMMUN à une conversation — la durée de vie des messages
 * (#26334) et le fond commun (#26356). UNE loi pour la passerelle, qui refuse,
 * et pour les clients, qui n'offrent un réglage qu'à qui peut le changer.
 *
 * - En privé, les DEUX personnes, à égalité : leur rôle dit qui a ouvert le fil,
 *   pas une autorité sur l'autre. Rien quand l'une a bloqué l'autre.
 * - Ailleurs, le créateur et les administrateurs (`actorHasMinimumRole`).
 * - Jamais sur la conversation globale, ni sur un type qu'on ne connaît pas.
 *
 * Un fichier posé comme fond COMMUN s'impose à l'écran des autres : en privé il
 * demande d'être Amis, et une conversation chiffrée de bout en bout se limite aux
 * modèles et aux couleurs, qu'aucun serveur n'a à lire.
 */

import { relationLevelIfAtLeast } from '../types/relation.js';
import { MemberRole } from '../types/role-types.js';
import { actorHasMinimumRole } from './conversation-authority.js';

export type CommonSettingsReader = {
  readonly conversationType: string | null | undefined;
  /** `Participant.role` dans cette conversation, et `User.role`. */
  readonly conversationRole?: string | null;
  readonly platformRole?: string | null;
  readonly isLivingMember: boolean;
  /** En privé : l'une des deux personnes a bloqué l'autre. */
  readonly blocked: boolean;
};

export type SharedBackgroundReader = CommonSettingsReader & {
  readonly encryptionMode?: string | null;
  /** En privé : le niveau EFFECTIF entre les deux personnes ; absent ou inconnu = aucun lien. */
  readonly peerLevel?: string | null;
};

/** `catalog` : les modèles et les couleurs. `all` : une image ou une vidéo aussi. */
export type SharedBackgroundScope = 'none' | 'catalog' | 'all';

const RANKED_TYPES: ReadonlySet<string> = new Set(['group', 'public', 'broadcast']);

export function mayChangeCommonSettings(reader: CommonSettingsReader): boolean {
  if (!reader.isLivingMember) return false;
  if (reader.conversationType === 'direct') return !reader.blocked;
  return RANKED_TYPES.has(reader.conversationType ?? '') && actorHasMinimumRole(reader, MemberRole.ADMIN);
}

export function sharedBackgroundScope(reader: SharedBackgroundReader): SharedBackgroundScope {
  if (!mayChangeCommonSettings(reader)) return 'none';
  if (reader.encryptionMode?.toLowerCase() === 'e2ee') return 'catalog';
  const strangers = reader.conversationType === 'direct' && relationLevelIfAtLeast(reader.peerLevel, 'FRIEND') === null;
  return strangers ? 'catalog' : 'all';
}
