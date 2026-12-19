import { canonicalTimeZone } from '@meeshy/shared/utils/local-time';

import type { ApiResult } from '@/lib/api/http';

/**
 * **CE NAVIGATEUR RAPPORTE SON FUSEAU** (#18739, TEL-03) — le pendant web de `NSSystemTimeZoneDidChange` (iOS) et
 * d'`ACTION_TIMEZONE_CHANGED` (Android). Un navigateur ne reçoit aucun événement de changement de fuseau : il le relit
 * au démarrage authentifié et à chaque retour de visibilité (l'ordinateur sort de veille à l'autre bout du monde).
 *
 * Dédoublonné : rien ne repart tant que le fuseau n'a pas changé depuis le dernier envoi RÉUSSI pour ce compte — un
 * envoi refusé (hors ligne) se retente au rapport suivant. Jamais une position : un identifiant IANA reconnu, et rien
 * d'autre.
 */

type ZoneSource = () => string | undefined;

const intlZone: ZoneSource = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Le fuseau de ce navigateur sous sa forme canonique, ou `null` s'il est illisible. */
export function deviceTimeZone(read: ZoneSource = intlZone): string | null {
  try {
    const zone = read();
    return zone === undefined ? null : canonicalTimeZone(zone);
  } catch {
    return null;
  }
}

export type TimeZoneReporter = (account: string) => Promise<void>;

export function createTimeZoneReporter({
  send,
  read = () => deviceTimeZone(),
  onSent,
}: {
  readonly send: (timeZone: string) => Promise<ApiResult<{ readonly timeZone: string }>>;
  readonly read?: () => string | null;
  readonly onSent?: (sent: { readonly account: string; readonly timeZone: string }) => void;
}): TimeZoneReporter {
  let delivered: string | null = null;
  let pending: string | null = null;
  return async (account) => {
    const timeZone = read();
    if (timeZone === null) return;
    const key = `${account}\n${timeZone}`;
    if (key === delivered || key === pending) return;
    pending = key;
    const result = await send(timeZone).catch((): ApiResult<{ readonly timeZone: string }> => ({ ok: false, status: 0, error: 'réseau' }));
    if (pending === key) pending = null;
    if (!result.ok) return;
    delivered = key;
    onSent?.({ account, timeZone });
  };
}

type VisibilityDocument = {
  readonly visibilityState: string;
  addEventListener(type: 'visibilitychange', handler: () => void): void;
  removeEventListener(type: 'visibilitychange', handler: () => void): void;
};

/** Rapporte maintenant, puis à chaque retour au premier plan ; débrancher retire l'écouteur. */
export function bindTimeZoneReport({ doc, report }: { readonly doc: VisibilityDocument; readonly report: () => void }): () => void {
  const onVisibility = (): void => {
    if (doc.visibilityState === 'visible') report();
  };
  report();
  doc.addEventListener('visibilitychange', onVisibility);
  return () => doc.removeEventListener('visibilitychange', onVisibility);
}
