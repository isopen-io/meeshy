/**
 * #14677 (reste) — la disponibilité servie à l’expéditeur ne porte plus
 * d’heure de remise à zéro : le fuseau du destinataire n’est plus déductible
 * de la réponse. Le quota, lui, reste compté par jour calendaire du
 * DESTINATAIRE, côté serveur : seule la clé interne le prouve.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import { bringAvailability, type BringDeps } from '../../../../services/bring/bringService';
import { memoryBringRecipients } from '../../../../services/bring/bringRecipients';
import { AUTRE, MOI, NOW, lien } from '../../../helpers/relation-app';

const user = (id: string, timezone: string | null) => ({
  id, isActive: true, deletedAt: null, deactivatedAt: null, timezone, birthDate: null,
  displayName: 'X', username: 'x', avatar: null,
  systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
});

const memCache = () => {
  const m = new Map<string, string>();
  return {
    store: m,
    get: async (k: string) => m.get(k) ?? null,
    getStrict: async (k: string) => m.get(k) ?? null,
    set: async (k: string, v: string) => { m.set(k, v); },
    setStrict: async (k: string, v: string) => { m.set(k, v); },
    setnx: async (k: string, v: string) => { if (m.has(k)) return false; m.set(k, v); return true; },
    setnxStrict: async (k: string, v: string) => { if (m.has(k)) return false; m.set(k, v); return true; },
    swapStrict: async (k: string, v: string) => { const old = m.get(k) ?? null; m.set(k, v); return old; },
    swapUnlessStrict: async (k: string, v: string, keep: readonly string[]) => {
      const old = m.get(k) ?? null;
      if (old !== null && keep.includes(old)) return old;
      m.set(k, v);
      return old;
    },
    advanceStrict: async (k: string, from: string, to: string) => { if (m.get(k) !== from) return false; m.set(k, to); return true; },
    del: async (k: string) => { m.delete(k); },
  };
};

type MondeOptions = {
  readonly timezone?: string | null;
  readonly now?: Date;
  readonly bringBlockedAt?: Date | null;
  /** `null` = compteur injoignable. */
  readonly quota?: { readonly remaining: number; readonly exceeded: boolean } | null;
};

function monde(options: MondeOptions = {}): { readonly deps: BringDeps; readonly clesQuota: string[] } {
  const now = options.now ?? NOW;
  const timezone = options.timezone ?? null;
  const clesQuota: string[] = [];
  const quota = options.quota === undefined ? { remaining: 2, exceeded: false } : options.quota;
  const deps: BringDeps = {
    prisma: {
      user: {
        findUnique: async (a: { where: { id: string } }) => user(a.where.id, a.where.id === AUTRE ? timezone : null),
        findFirst: async () => null,
      },
      userRelation: { findUnique: async () => lien('CLOSE', 'CLOSE') },
      friendRequest: { findFirst: async () => null },
      relationFeatureSetting: { findUnique: async () => ({ bringBlockedAt: options.bringBlockedAt ?? null }) },
      userPreferences: { findUnique: async () => null },
    } as never,
    cache: memCache(),
    recipients: memoryBringRecipients(() => now.getTime()),
    quota: {
      consume: async (_perDay: number, key: string) => { clesQuota.push(key); return quota; },
      release: async () => undefined,
    },
    thresholds: { bring: { perDay: { FRIEND: 1, CLOSE: 3, BLOOD: 30, ATOM: null } } } as never,
    io: { to: () => ({ emit: () => undefined }) } as never,
    push: { sendToUser: async () => [] } as never,
    now: () => new Date(now),
    criticalAlerts: false,
    enabled: true,
    report: () => undefined,
  };
  return { deps, clesQuota };
}

describe('#14677 — aucune heure de remise à zéro dans la disponibilité servie', () => {
  it('ouverte : seulement available, perDay et remainingToday ; le quota est lu sur le jour du DESTINATAIRE', async () => {
    // 16:00Z : encore le 31 en UTC, déjà le 1er à Tokyo (UTC+9).
    const { deps, clesQuota } = monde({ timezone: 'Asia/Tokyo', now: new Date('2026-10-31T16:00:00Z') });

    const dispo = await bringAvailability(deps, MOI, AUTRE);

    expect(dispo).toEqual({ userId: AUTRE, available: true, perDay: 3, remainingToday: 2 });
    expect(dispo).not.toHaveProperty('resetsAt');
    expect(clesQuota).toEqual([`${MOI}:${AUTRE}:2026-11-01`]);
  });

  it('un fuseau illisible compte sur le jour UTC, sans heure servie', async () => {
    const { deps, clesQuota } = monde({ timezone: 'Mars/Olympus', now: new Date('2026-10-31T16:00:00Z') });

    const dispo = await bringAvailability(deps, MOI, AUTRE);

    expect(dispo).toEqual({ userId: AUTRE, available: true, perDay: 3, remainingToday: 2 });
    expect(dispo).not.toHaveProperty('resetsAt');
    expect(clesQuota).toEqual([`${MOI}:${AUTRE}:2026-10-31`]);
  });

  it('compteur injoignable : fermée, 0 restant, et toujours aucune heure — même pour un destinataire à Tokyo', async () => {
    const { deps } = monde({ timezone: 'Asia/Tokyo', quota: null });

    const dispo = await bringAvailability(deps, MOI, AUTRE);

    expect(dispo).toEqual({ userId: AUTRE, available: false, perDay: 0, remainingToday: 0 });
    expect(dispo).not.toHaveProperty('resetsAt');
  });

  it('refusé (Bring bloqué par personne) : fermée, 0 restant, aucune heure, sans consulter le compteur', async () => {
    const { deps, clesQuota } = monde({ timezone: 'Asia/Tokyo', bringBlockedAt: NOW });

    const dispo = await bringAvailability(deps, MOI, AUTRE);

    expect(dispo).toEqual({ userId: AUTRE, available: false, perDay: 0, remainingToday: 0 });
    expect(dispo).not.toHaveProperty('resetsAt');
    expect(clesQuota).toEqual([]);
  });
});
