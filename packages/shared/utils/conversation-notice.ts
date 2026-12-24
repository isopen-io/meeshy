/**
 * Avis de vie d'un groupe — « Demo a retiré Bob », « Bob a quitté la
 * conversation », « Nom du groupe modifié », « Photo du groupe modifiée » (#7593).
 *
 * Même contrat que l'avis d'arrivée (`join-notice.ts`) : le sens voyage dans
 * `Message.metadata`, jamais dans le texte. Le `content` stocké n'est qu'un
 * repli français pour les surfaces sans rendu dédié. La ligne de liste lit
 * la clé localisable que le gateway en dérive (`system.member-removed`, …).
 *
 * L'ajout par un tiers n'est PAS ici : c'est un avis d'arrivée qui porte
 * `addedBy` (`join-notice.ts`), pour que les clients qui dessinent déjà la
 * carte d'arrivée continuent de la dessiner.
 */

import { messageLifetimeParts } from './message-lifetime.js';

/** Qui a fait le geste, ou qui l'a subi — `Participant.id` et nom affiché. */
export type NoticeActor = {
  readonly participantId: string;
  readonly displayName: string;
};

export const CONVERSATION_NOTICE_KINDS = [
  'member-removed',
  'member-left',
  'conversation-renamed',
  'conversation-image',
  'message-lifetime',
  'conversation-background',
] as const;

export type ConversationNoticeKind = (typeof CONVERSATION_NOTICE_KINDS)[number];

export type MemberRemovedNotice = {
  readonly kind: 'member-removed';
  readonly actor: NoticeActor;
  readonly target: NoticeActor;
};

export type ActorOnlyNotice = {
  readonly kind: 'member-left' | 'conversation-renamed' | 'conversation-image';
  readonly actor: NoticeActor;
};

/** #26334 — qui a réglé la durée de vie des messages, et sur quoi (`null` = désactivée). */
export type MessageLifetimeNotice = {
  readonly kind: 'message-lifetime';
  readonly actor: NoticeActor;
  readonly seconds: number | null;
};

/** #26356 — qui a changé le fond COMMUN, ou l'a retiré (`reset` : chacun retrouve le fond du type). Jamais quel fond. */
export type ConversationBackgroundNotice = {
  readonly kind: 'conversation-background';
  readonly actor: NoticeActor;
  readonly change: 'set' | 'reset';
};

export type ConversationNotice = MemberRemovedNotice | ActorOnlyNotice | MessageLifetimeNotice | ConversationBackgroundNotice;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Lit un acteur, ou rend `null` : les deux champs, non vides, et rien d'autre. */
export function parseNoticeActor(value: unknown): NoticeActor | null {
  const raw = asRecord(value);
  if (!raw) return null;
  if (typeof raw.participantId !== 'string' || !raw.participantId) return null;
  if (typeof raw.displayName !== 'string' || !raw.displayName) return null;
  return { participantId: raw.participantId, displayName: raw.displayName };
}

function isNoticeKind(kind: unknown): kind is ConversationNoticeKind {
  return typeof kind === 'string' && (CONVERSATION_NOTICE_KINDS as readonly string[]).includes(kind);
}

/**
 * Lit `Message.metadata` comme un avis de vie du groupe, ou rend `null`.
 * VALIDE plutôt que caste : la colonne est partagée par toutes les familles
 * de messages système.
 */
export function parseConversationNotice(metadata: unknown): ConversationNotice | null {
  const raw = asRecord(metadata);
  if (!raw || !isNoticeKind(raw.kind)) return null;
  const actor = parseNoticeActor(raw.actor);
  if (!actor) return null;
  if (raw.kind === 'message-lifetime') {
    const { seconds } = raw;
    if (seconds === null) return { kind: raw.kind, actor, seconds };
    return typeof seconds === 'number' && messageLifetimeParts(seconds / 60) ? { kind: raw.kind, actor, seconds } : null;
  }
  if (raw.kind === 'conversation-background') {
    const { change } = raw;
    return change === 'set' || change === 'reset' ? { kind: raw.kind, actor, change } : null;
  }
  if (raw.kind !== 'member-removed') return { kind: raw.kind, actor };
  const target = parseNoticeActor(raw.target);
  return target ? { kind: 'member-removed', actor, target } : null;
}
