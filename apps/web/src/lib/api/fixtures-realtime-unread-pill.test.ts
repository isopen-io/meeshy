import { describe, expect, test } from 'bun:test';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import type { UnreadAttachmentMessage } from '@/lib/view/unread-below';
import { unreadCallOf, unreadVoiceOf } from '@/lib/view/unread-below';

import { LIVE_3_CREATED_AT, LIVE_CONVERSATION_ID } from './fixtures-live';
import { LIVE_SCHEDULE, UNREAD_PILL_ARRIVALS } from './fixtures-realtime';

/**
 * #25569 — LA PASTILLE DE RETOUR EN BAS SE VOIT AU NAVIGATEUR : la chronologie de `c-live`
 * fait arriver, APRÈS tout ce que les gates existants mesurent, assez de messages pour que le
 * fil défile, puis un vocal ordinaire et un appel manqué. Ce témoin lit la DONNÉE avec les
 * vrais résolveurs de la pastille (`unreadVoiceOf`, `unreadCallOf`) : une charge qu'ils ne
 * reconnaîtraient pas laisserait le gate navigateur sans rien à voir.
 */
const messageOf = (id: string) => {
  const entry = LIVE_SCHEDULE.find((e) => e.event === SERVER_EVENTS.MESSAGE_NEW && (e.payload as { readonly id: string }).id === id);
  return { entry, payload: entry?.payload as (UnreadAttachmentMessage & { readonly conversationId: string; readonly createdAt: string; readonly senderId: string }) | undefined };
};

describe('les arrivées de la pastille de retour en bas (#25569)', () => {
  test('elles tombent après le dernier fait que les gates existants lisent', () => {
    const earlier = LIVE_SCHEDULE.filter((e) => e.kind === 'once' && !UNREAD_PILL_ARRIVALS.ids.includes((e.payload as { readonly id?: string }).id ?? ''));
    const last = Math.max(...earlier.map((e) => (e.kind === 'once' ? e.atMs : 0)));
    const first = Math.min(...UNREAD_PILL_ARRIVALS.ids.map((id) => {
      const { entry } = messageOf(id);
      return entry?.kind === 'once' ? entry.atMs : Number.POSITIVE_INFINITY;
    }));
    expect(first).toBeGreaterThan(last);
  });

  test('elles se rangent SOUS le dernier message du corpus, d’un autre que le lecteur', () => {
    for (const id of UNREAD_PILL_ARRIVALS.ids) {
      const { payload } = messageOf(id);
      expect(payload?.conversationId).toBe(LIVE_CONVERSATION_ID);
      expect(Date.parse(payload?.createdAt ?? '')).toBeGreaterThan(Date.parse(LIVE_3_CREATED_AT));
      expect(payload?.senderId).toBe('u-kwame');
    }
  });

  test('le vocal s’écoute depuis la pastille, puis l’appel manqué y montre son glyphe rouge', () => {
    const now = Date.parse(LIVE_3_CREATED_AT) + 3_600_000;
    const voice = messageOf(UNREAD_PILL_ARRIVALS.voiceId).payload;
    expect(unreadVoiceOf(voice, { preferredLanguages: ['fr'], now })?.durationSeconds).toBeGreaterThan(0);
    expect(unreadCallOf(messageOf(UNREAD_PILL_ARRIVALS.callId).payload)).toEqual({ media: 'audio', tone: 'error' });
    const order = [UNREAD_PILL_ARRIVALS.voiceId, UNREAD_PILL_ARRIVALS.callId].map((id) => {
      const { entry } = messageOf(id);
      return entry?.kind === 'once' ? entry.atMs : 0;
    });
    expect(order[0]).toBeLessThan(order[1] as number);
  });
});
