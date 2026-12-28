/**
 * Le mode lent d'une conversation tient sous des envois SIMULTANÉS : la ligne `Message`
 * n'existe qu'après l'écriture, donc une lecture seule laissait passer toute une rafale.
 * Jumelle de `globalNewcomerReservation.test.ts`, qui tient la même promesse au salon global.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import {
  admitConversationWriteFor,
  isConversationWriteRefused,
  type ConversationWriteAdmission,
} from '../../../../services/messaging/conversationWriteAdmission';
import { cacheSendReservations, type ReservationCache } from '../../../../services/messaging/newcomerSendReservations';

const CONVERSATION_ID = '507f1f77bcf86cd799439011';
const NOW = Date.UTC(2026, 11, 25, 12, 0, 0);

type Entry = { readonly value: string; readonly expiresAt: number };

/** Un cache partagé dont l'horloge est celle des témoins : `SET NX` atomique, et des clés qui expirent. */
const sharedCache = () => {
  const entries = new Map<string, Entry>();
  const clock = { now: NOW };
  const living = (key: string) => {
    const entry = entries.get(key);
    return entry && entry.expiresAt > clock.now ? entry : undefined;
  };
  const cache: ReservationCache = {
    setnx: async (key, value, ttlSeconds = 0) => {
      if (living(key)) return false;
      entries.set(key, { value, expiresAt: clock.now + ttlSeconds * 1000 });
      return true;
    },
    get: async (key) => living(key)?.value ?? null,
    del: async (key) => { entries.delete(key); },
  };
  return { cache, clock };
};

const brokenCache: ReservationCache = {
  setnx: async () => { throw new Error('cache injoignable'); },
  get: async () => { throw new Error('cache injoignable'); },
  del: async () => { throw new Error('cache injoignable'); },
};

/** Une conversation où l'expéditeur n'a encore RIEN persisté : l'état que lit chaque envoi d'une rafale. */
const slowGroup = ({ role = 'member', slowModeSeconds = 60, cache }: { readonly role?: string; readonly slowModeSeconds?: number; readonly cache?: ReservationCache } = {}) => {
  const shared = sharedCache();
  const settings = { slowModeSeconds };
  const prisma = {
    participant: { findUnique: async () => ({ role, user: { role: 'USER' } }) },
    message: { findFirst: async () => null },
  };
  const admit = ({ sendId, sender = 'participant-1', after = 0 }: { readonly sendId?: string; readonly sender?: string; readonly after?: number } = {}) => {
    shared.clock.now = NOW + after * 1000;
    return admitConversationWriteFor(prisma as never, {
      conversation: { type: 'group', isActive: true, closedAt: null, defaultWriteRole: 'everyone', slowModeSeconds: settings.slowModeSeconds },
      conversationId: CONVERSATION_ID,
      senderParticipantId: sender,
      reservations: cacheSendReservations(() => cache ?? shared.cache),
      sendId,
      now: shared.clock.now,
    });
  };
  return { admit, setSlowMode: (seconds: number) => { settings.slowModeSeconds = seconds; } };
};

const admittedAmong = (admissions: readonly ConversationWriteAdmission[]) => admissions.filter((admission) => !isConversationWriteRefused(admission)).length;

const release = async (admission: ConversationWriteAdmission) => {
  if (isConversationWriteRefused(admission) || !admission.releaseReservation) throw new Error('réservation attendue');
  await admission.releaseReservation();
};

describe('le mode lent d’une conversation sous envois simultanés', () => {
  it('n’admet qu’un envoi sur dix lancés ensemble, et dit aux neuf autres d’attendre la fenêtre réglée', async () => {
    const { admit } = slowGroup({ slowModeSeconds: 3600 });

    const admissions = await Promise.all(Array.from({ length: 10 }, (_, index) => admit({ sendId: `envoi-${index}` })));

    expect(admittedAmong(admissions)).toBe(1);
    expect(admissions.filter(isConversationWriteRefused)).toEqual(
      Array.from({ length: 9 }, () => ({ admitted: false, reason: 'slow-mode-active', retryAfterSeconds: 3600 })),
    );
  });

  it('n’admet qu’un envoi même quand aucun ne porte d’identifiant', async () => {
    const { admit } = slowGroup();

    expect(admittedAmong(await Promise.all(Array.from({ length: 10 }, () => admit())))).toBe(1);
  });

  it('laisse passer le renvoi du même message', async () => {
    const { admit } = slowGroup();

    expect(admittedAmong(await Promise.all([admit({ sendId: 'le-meme' }), admit({ sendId: 'le-meme' })]))).toBe(2);
  });

  it('rend la place quand l’envoi admis n’est pas écrit', async () => {
    const { admit } = slowGroup();
    await release(await admit({ sendId: 'perdu' }));

    expect(admittedAmong([await admit({ sendId: 'suivant' })])).toBe(1);
  });

  it('ne fait pas attendre une autre personne', async () => {
    const { admit } = slowGroup();

    expect(admittedAmong(await Promise.all([admit({ sender: 'ana' }), admit({ sender: 'ben' })]))).toBe(2);
  });

  it('un envoi coupé avant d’écrire ne fait pas taire son auteur pour une heure', async () => {
    const { admit } = slowGroup({ slowModeSeconds: 3600 });
    await admit({ sendId: 'coupé' });

    expect(await admit({ sendId: 'trop-tot', after: 20 })).toEqual({ admitted: false, reason: 'slow-mode-active', retryAfterSeconds: 3580 });
    expect(admittedAmong([await admit({ sendId: 'plus-tard', after: 61 })])).toBe(1);
  });

  it('un mode lent raccourci vaut tout de suite', async () => {
    const { admit, setSlowMode } = slowGroup({ slowModeSeconds: 3600 });
    await admit({ sendId: 'avant' });
    setSlowMode(5);

    expect(admittedAmong([await admit({ sendId: 'après', after: 6 })])).toBe(1);
  });

  it('un cache injoignable laisse écrire, comme avant', async () => {
    const { admit } = slowGroup({ cache: brokenCache });

    expect(admittedAmong(await Promise.all([admit(), admit()]))).toBe(2);
  });

  it('un modérateur n’attend toujours pas', async () => {
    const { admit } = slowGroup({ role: 'moderator' });

    expect(admittedAmong(await Promise.all([admit(), admit(), admit()]))).toBe(3);
  });
});
