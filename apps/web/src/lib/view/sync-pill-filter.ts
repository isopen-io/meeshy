import type { Conversation } from '@/lib/api/types';

import type { PillAnnouncement } from './sync-pill-announcements';

/**
 * **CE QUE LA PASTILLE DIT, EN FAMILLES, ET CE QUE L'UTILISATEUR CHOISIT D'EN VOIR** (#25339) — miroir de
 * `SyncPillCategory`, `SyncPillTypingDestination`, `SyncPillPreferences` et `SyncPillFilter`
 * (`apps/ios/Meeshy/Features/Main/Components/SyncPillCategory.swift`, #25336). Toute évolution de la loi touche
 * les deux.
 *
 * La pastille est le SEUL porteur des signaux d'état dynamiques : la frappe, la connexion, les envois, les annonces
 * des proches, l'acte du Jeu. C'est la FAMILLE — jamais l'entrée — que l'utilisateur règle, et deux familles ne se
 * règlent pas : un envoi qui a renoncé et une alerte d'un proche demandent une réaction.
 *
 * `network` est la famille `connection` d'iOS : sur le web, ce mot en littéral est réservé au lecteur unique des signaux
 * de l'appareil (`lib/device/capability-guard.test.ts`).
 */
export type SyncPillCategory = 'typing' | 'network' | 'outbox' | 'outboxFailure' | 'closeOnes' | 'game' | 'safety';

export const isSilenceable = (category: SyncPillCategory): boolean => category !== 'outboxFailure' && category !== 'safety';

/** Où l'on écrit : l'Inbox (à deux), un groupe privé, ou une conversation ouverte. */
export type SyncPillTypingDestination = 'direct' | 'group' | 'community';

/** Une conversation pas encore dans la liste se lit comme un groupe : dans le doute, la pastille se tait. */
export function typingDestinationOf(type: Conversation['type'] | undefined): SyncPillTypingDestination {
  if (type === 'direct') return 'direct';
  if (type === 'public' || type === 'global' || type === 'broadcast') return 'community';
  return 'group';
}

/** Un réglage LOCAL à l'appareil : il ne change que l'affichage, rien de ce que le serveur envoie. */
export type SyncPillPreferences = {
  readonly showsConnection: boolean;
  readonly showsOutbox: boolean;
  readonly showsCloseOnes: boolean;
  readonly showsGame: boolean;
  readonly typingInDirect: boolean;
  readonly typingInGroups: boolean;
  readonly typingInCommunities: boolean;
};

/** L'essentiel sans bruit : la frappe ne s'annonce que dans l'Inbox, où elle ne concerne que l'utilisateur. */
export const SYNC_PILL_DEFAULTS: SyncPillPreferences = {
  showsConnection: true,
  showsOutbox: true,
  showsCloseOnes: true,
  showsGame: true,
  typingInDirect: true,
  typingInGroups: false,
  typingInCommunities: false,
};

const PREFERENCE_KEYS = Object.keys(SYNC_PILL_DEFAULTS) as readonly (keyof SyncPillPreferences)[];

/** Une charge illisible vaut les défauts ; un champ absent ou mal typé prend le sien — un réglage ancien ne se perd pas. */
export function parseSyncPillPreferences(raw: string | null): SyncPillPreferences {
  const record = readRecord(raw);
  if (record === null) return SYNC_PILL_DEFAULTS;
  return Object.fromEntries(
    PREFERENCE_KEYS.map((key) => {
      const value = record[key];
      return [key, typeof value === 'boolean' ? value : SYNC_PILL_DEFAULTS[key]];
    }),
  ) as SyncPillPreferences;
}

function readRecord(raw: string | null): Readonly<Record<string, unknown>> | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Readonly<Record<string, unknown>>) : null;
  } catch {
    return null;
  }
}

export function showsCategory(preferences: SyncPillPreferences, category: SyncPillCategory): boolean {
  switch (category) {
    case 'typing':
      return preferences.typingInDirect || preferences.typingInGroups || preferences.typingInCommunities;
    case 'network':
      return preferences.showsConnection;
    case 'outbox':
      return preferences.showsOutbox;
    case 'closeOnes':
      return preferences.showsCloseOnes;
    case 'game':
      return preferences.showsGame;
    case 'outboxFailure':
    case 'safety':
      return true;
  }
}

export function showsTyping(preferences: SyncPillPreferences, destination: SyncPillTypingDestination): boolean {
  if (destination === 'direct') return preferences.typingInDirect;
  if (destination === 'group') return preferences.typingInGroups;
  return preferences.typingInCommunities;
}

/** Chute, malaise, SOS et inactivité sont des ALERTES, quelle que soit leur issue ; le reste d'un proche s'annonce. */
export function announcementCategory(announcement: PillAnnouncement): SyncPillCategory {
  switch (announcement.icon.kind) {
    case 'game':
      return 'game';
    case 'fall':
    case 'unwell':
    case 'sos':
    case 'inactivity':
      return 'safety';
    default:
      return 'closeOnes';
  }
}

/** Les annonces à dire, dans l'ordre : une alerte passe devant tout, l'ordre d'arrivée tient pour le reste. */
export function visibleAnnouncements(queue: readonly PillAnnouncement[], preferences: SyncPillPreferences): readonly PillAnnouncement[] {
  const kept = queue.filter((announcement) => showsCategory(preferences, announcementCategory(announcement)));
  const leads = (announcement: PillAnnouncement): boolean => announcementCategory(announcement) === 'safety';
  return [...kept.filter(leads), ...kept.filter((announcement) => !leads(announcement))];
}

export type TypingPillTarget = { readonly conversationId: string; readonly names: readonly string[] };

/**
 * La frappe que la pastille annonce : la première conversation (ordre stable des identifiants, comme
 * `ConnectionBanner.typingEntries` iOS) où quelqu'un écrit, hors de celle qui est ouverte — son fil le dit déjà —, et
 * dont la destination est choisie par l'utilisateur. `typists` : conversation → noms, le lecteur déjà retiré
 * (`typistNamesOf`).
 */
export function typingPillTarget(input: {
  readonly typists: Readonly<Record<string, readonly string[]>>;
  readonly openConversationId: string | null;
  readonly preferences: SyncPillPreferences;
  readonly typeOf: (conversationId: string) => Conversation['type'] | undefined;
}): TypingPillTarget | null {
  const found = Object.keys(input.typists)
    .sort()
    .find((id) => id !== input.openConversationId
      && (input.typists[id]?.length ?? 0) > 0
      && showsTyping(input.preferences, typingDestinationOf(input.typeOf(id))));
  return found === undefined ? null : { conversationId: found, names: input.typists[found] ?? [] };
}
