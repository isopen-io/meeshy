import { RELATION_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/relation-event-names';
import type { RelationSettingsScope } from '@meeshy/shared/types/socketio-events/relation';
import type { QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import {
  batteryPersonSettingsQueryKey,
  personSettingsQueryKey,
  phoneReachabilityPersonSettingsQueryKey,
} from '@/lib/api/realtime-catch-up-keys';

/**
 * **CE QUE J'ACCORDE À UNE PERSONNE SUIT SUR MES AUTRES APPAREILS** (#19397) —
 * `relation:settings-changed` part vers MA seule room après chaque écriture
 * acceptée d'un réglage par personne (Bring, talkie, ensemble, partages du
 * rituel, batterie, injoignabilité). La charge ne porte aucune valeur : la fiche
 * ouverte relit la route de sa famille, qui reste la seule source. Un onglet
 * qui n'affiche pas cette personne n'a rien à relire — la lecture suivante
 * ira de toute façon au serveur une fois périmée. Un signal perdu pendant une
 * coupure de socket est rattrapé par la reconnexion (`CATCH_UP_FAMILIES`).
 */

const SCOPES: ReadonlySet<string> = new Set<RelationSettingsScope>(['person', 'battery', 'phone-reachability']);

export type RelationSettingsChange = { readonly userId: string; readonly scope: RelationSettingsScope };


export function relationSettingsChangeOf(raw: unknown): RelationSettingsChange | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { userId, scope } = raw as { readonly userId?: unknown; readonly scope?: unknown };
  if (typeof userId !== 'string' || userId.length === 0) return null;
  if (typeof scope !== 'string' || !SCOPES.has(scope)) return null;
  return { userId, scope: scope as RelationSettingsScope };
}

function invalidateSettings(client: QueryClient, change: RelationSettingsChange): void {
  if (change.scope === 'person') return void client.invalidateQueries({ queryKey: personSettingsQueryKey(change.userId), exact: true });
  if (change.scope === 'battery') return void client.invalidateQueries({ queryKey: batteryPersonSettingsQueryKey(change.userId), exact: true });
  return void client.invalidateQueries({ queryKey: phoneReachabilityPersonSettingsQueryKey(change.userId), exact: true });
}

export function applyRelationSettingsChanged(client: QueryClient, watched: RelationSettingsChange, raw: unknown): boolean {
  const change = relationSettingsChangeOf(raw);
  if (change === null || change.userId !== watched.userId || change.scope !== watched.scope) return false;
  invalidateSettings(client, change);
  return true;
}

export function useRelationSettingsLive(params: { readonly client: QueryClient; readonly watched: RelationSettingsChange; readonly enabled: boolean }): void {
  const { client, enabled } = params;
  const { userId, scope } = params.watched;
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    let stop: (() => void) | null = null;
    const watched: RelationSettingsChange = { userId, scope };
    const onChange = (raw: unknown): void => void applyRelationSettingsChanged(client, watched, raw);
    void import('@/lib/api/realtime').then(
      ({ watchLiveSocket }) => {
        if (!live) return;
        stop = watchLiveSocket((socket) => {
          socket.on(RELATION_SERVER_EVENTS.RELATION_SETTINGS_CHANGED, onChange);
          return () => socket.off(RELATION_SERVER_EVENTS.RELATION_SETTINGS_CHANGED, onChange);
        });
      },
      () => undefined,
    );
    return () => {
      live = false;
      stop?.();
    };
  }, [client, enabled, userId, scope]);
}
