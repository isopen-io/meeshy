import { RELATION_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/relation-event-names';
import type { RelationSettingsScope } from '@meeshy/shared/types/socketio-events/relation';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { useEffect } from 'react';

/**
 * **CE QUE J'ACCORDE À UNE PERSONNE SUIT SUR MES AUTRES APPAREILS** (#19397) —
 * `relation:settings-changed` part vers MA seule room après chaque écriture
 * acceptée d'un réglage par personne (Bring, talkie, ensemble, partages du
 * rituel, batterie, injoignabilité). La charge ne porte aucune valeur : la fiche
 * ouverte relit la route de sa famille, qui reste la seule source. Un onglet
 * qui n'affiche pas cette personne n'a rien à relire — la lecture suivante
 * ira de toute façon au serveur une fois périmée.
 */

const SCOPES: ReadonlySet<string> = new Set<RelationSettingsScope>(['person', 'battery', 'phone-reachability']);

export type RelationSettingsChange = { readonly userId: string; readonly scope: RelationSettingsScope };

export type WatchedRelationSettings = RelationSettingsChange & { readonly queryKey: QueryKey };

export function relationSettingsChangeOf(raw: unknown): RelationSettingsChange | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { userId, scope } = raw as { readonly userId?: unknown; readonly scope?: unknown };
  if (typeof userId !== 'string' || userId.length === 0) return null;
  if (typeof scope !== 'string' || !SCOPES.has(scope)) return null;
  return { userId, scope: scope as RelationSettingsScope };
}

export function applyRelationSettingsChanged(client: QueryClient, watched: WatchedRelationSettings, raw: unknown): boolean {
  const change = relationSettingsChangeOf(raw);
  if (change === null || change.userId !== watched.userId || change.scope !== watched.scope) return false;
  void client.invalidateQueries({ queryKey: watched.queryKey, exact: true });
  return true;
}

export function useRelationSettingsLive(params: { readonly client: QueryClient; readonly watched: WatchedRelationSettings; readonly enabled: boolean }): void {
  const { client, enabled } = params;
  const { userId, scope, queryKey } = params.watched;
  const keyText = JSON.stringify(queryKey);
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    let stop: (() => void) | null = null;
    const watched: WatchedRelationSettings = { userId, scope, queryKey: JSON.parse(keyText) as QueryKey };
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
  }, [client, enabled, userId, scope, keyText]);
}
