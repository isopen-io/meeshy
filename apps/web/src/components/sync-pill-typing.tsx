import { useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand/react';

import { apiDeps } from '@/lib/api/deps';
import { findCachedConversation } from '@/lib/api/conversations';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { typingStore, typistNamesOf } from '@/lib/api/typing-store';
import { resolveViewer } from '@/lib/api/viewer';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useRoute } from '@/lib/router';
import { typingPillTarget, type SyncPillPreferences, type TypingPillTarget } from '@/lib/view/sync-pill-filter';
import { interfaceTypingFormatter, typingAnnouncement } from '@/lib/view/typing-roster';
import { href, navigate } from '@/routes/route-table';

import { TypingDots } from './typing-dots';

/**
 * **QUELQU'UN ÉCRIT AILLEURS** (#25339) — miroir de `ConnectionBanner.typingEntries` iOS : la pastille annonce la
 * frappe d'une conversation qui n'est PAS ouverte (son fil la dit déjà), selon la destination que l'utilisateur a
 * choisie (l'Inbox par défaut). Le toucher mène à la conversation.
 *
 * La file de frappe garde une entrée jusqu'à `typing:stop` ou jusqu'à son échéance de sûreté, qu'aucun événement
 * n'annonce : le réveil est donc armé sur la PREMIÈRE échéance, jamais sur un intervalle.
 */
export function useTypingPillTarget(preferences: SyncPillPreferences): TypingPillTarget | null {
  const session = useStore(sessionStore, (state) => state.session);
  const viewerId = useMemo(() => resolveViewer({ source: apiDeps.source, session }).id ?? '', [session]);
  const byConversation = useStore(typingStore, (state) => state.byConversation);
  const route = useRoute();
  const openConversationId = route.key === 'thread' ? (route.params['conversation'] ?? null) : null;
  const [now, setNow] = useState(() => Date.now());

  const nextExpiry = useMemo(() => {
    const later = Object.values(byConversation).flat().map((entry) => entry.expiresAt).filter((at) => at > Date.now());
    return later.length === 0 ? null : Math.min(...later);
  }, [byConversation, now]);

  useEffect(() => {
    if (nextExpiry === null) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, nextExpiry - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [nextExpiry]);

  return useMemo(
    () =>
      typingPillTarget({
        typists: typistNamesOf({ byConversation }, viewerId, Date.now()),
        openConversationId,
        preferences,
        typeOf: (id) => findCachedConversation(appQueryClient, id)?.type,
      }),
    [byConversation, viewerId, openConversationId, preferences, now],
  );
}

/**
 * La frappe est la SEULE entrée en grande taille (`SyncPillMetrics.typing` iOS, ×1,6) : elle se lit d'un coup d'œil, et
 * se touche — 44 px de haut, la cible minimale.
 */
export function TypingPillBody({ target }: { readonly target: TypingPillTarget }) {
  const label = typingAnnouncement(target.names, interfaceTypingFormatter(currentInterfaceLanguage()));
  return (
    <button
      type="button"
      data-sync-pill="typing"
      data-sync-pill-conversation={target.conversationId}
      onClick={() => navigate(href('thread', { conversation: target.conversationId }))}
      className="btn-press pointer-events-auto flex min-h-11 max-w-full items-center gap-2 rounded-chip px-4 py-2 text-body font-semibold shadow-lg"
      style={{ backgroundColor: 'var(--color-ios-card)', color: 'var(--color-ios-ink)' }}
    >
      <TypingDots color="var(--color-brand)" />
      <span className="min-w-0 truncate">{label}</span>
    </button>
  );
}
