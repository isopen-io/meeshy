import { canonicalTimeZone } from '@meeshy/shared/utils/local-time';

import type { ApiResult } from '@/lib/api/http';
import { safeLocalStorage, type SafeStorage } from '@/lib/storage';

/**
 * **CE NAVIGATEUR RAPPORTE SON FUSEAU** (#18739, TEL-03) — le pendant web de `NSSystemTimeZoneDidChange` (iOS) et
 * d'`ACTION_TIMEZONE_CHANGED` (Android). Un navigateur ne reçoit aucun événement de changement de fuseau : il le relit
 * au démarrage authentifié et à chaque retour de visibilité (l'ordinateur sort de veille à l'autre bout du monde).
 *
 * Dédoublonné : rien ne repart tant que le fuseau n'a pas changé depuis le dernier envoi RÉUSSI pour ce compte — un
 * envoi refusé (hors ligne) se retente au rapport suivant. L'envoi réussi se garde sur l'appareil (#26652) : recharger la
 * page ne le redit pas. Passé {@link REPEAT_AFTER_MS} il se redit quand même : le serveur ne garde qu'UN fuseau par
 * compte, et le Ne pas déranger s'y règle — un second appareil, ailleurs, a pu dire le sien entre-temps. Jamais une position : un identifiant IANA reconnu, et rien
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

const DELIVERED_KEY = 'meeshy.time-zone.delivered';
const REPEAT_AFTER_MS = 6 * 3_600_000;

type Delivered = { readonly key: string; readonly at: number };

function readDelivered(storage: SafeStorage): Delivered | null {
  try {
    const held: unknown = JSON.parse(storage.getItem(DELIVERED_KEY) ?? 'null');
    if (typeof held !== 'object' || held === null || !('key' in held) || !('at' in held)) return null;
    return typeof held.key === 'string' && typeof held.at === 'number' ? { key: held.key, at: held.at } : null;
  } catch {
    return null;
  }
}

function keepDelivered(storage: SafeStorage, delivered: Delivered): void {
  try {
    storage.setItem(DELIVERED_KEY, JSON.stringify(delivered));
  } catch {
    /* Stockage plein : le fuseau se redira au prochain chargement. */
  }
}

export type TimeZoneReporter = (account: string) => Promise<void>;

export function createTimeZoneReporter({
  send,
  read = () => deviceTimeZone(),
  onSent,
  storage = safeLocalStorage(),
  now = Date.now,
}: {
  readonly send: (timeZone: string) => Promise<ApiResult<{ readonly timeZone: string }>>;
  readonly read?: () => string | null;
  readonly onSent?: (sent: { readonly account: string; readonly timeZone: string }) => void;
  readonly storage?: SafeStorage;
  readonly now?: () => number;
}): TimeZoneReporter {
  const isDelivered = (key: string): boolean => {
    const held = readDelivered(storage);
    return held !== null && held.key === key && now() - held.at < REPEAT_AFTER_MS;
  };
  let pending: string | null = null;
  return async (account) => {
    const timeZone = read();
    if (timeZone === null) return;
    const key = `${account}\n${timeZone}`;
    if (key === pending || isDelivered(key)) return;
    pending = key;
    const result = await send(timeZone).catch((): ApiResult<{ readonly timeZone: string }> => ({ ok: false, status: 0, error: 'réseau' }));
    if (pending === key) pending = null;
    if (!result.ok) return;
    keepDelivered(storage, { key, at: now() });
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
